/**
 * Full Images: wide or tall images in chat keep their real shape instead of being zoomed in and
 * cropped to fit a box, like on desktop.
 *
 * Chat is drawn natively from rows Discord builds in JavaScript. Each image in a row says how it
 * should fill its box; images set to fill (crop) are switched to fit (whole image, smaller box).
 * The settings page shows what Discord's image info looks like, to fine-tune this.
 *
 * JavaScript only, so it works on Android and iOS.
 */

import { Design } from '@valenced/discord/design'
import { lookupModule, waitForModules } from '@valenced/modules/finders'
import { withDefaultExport, withName } from '@valenced/modules/finders/filters'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { after, instead } from '@valenced/patcher'
import { React, ReactNative } from '@valenced/react'

const h = React.createElement as any
const D: any = Design

const stats = { rows: 0, images: 0, changed: 0, chat: 'waiting', shape: '', sizer: 'waiting', sized: 0, refit: 0, sizerIO: '', attach: 'waiting', attachShape: '', errors: [] as string[] }
const cleanups: Array<() => unknown> = []

function safely(label: string, fn: () => void) {
	try {
		fn()
	} catch (e: any) {
		stats.errors.push(`${label}: ${String(e?.message ?? e).slice(0, 100)}`)
	}
}

const isImageInfo = (o: any) => !!o && typeof o === 'object' && typeof o.width === 'number' && typeof o.height === 'number' && o.width > 0 && o.height > 0
const FILL = /^(cover|fill|crop|center_crop|centerCrop|aspectFill|scaleAspectFill)$/i
const FIT_FOR: Record<string, string> = { cover: 'contain', fill: 'contain', crop: 'fit', center_crop: 'fit_center', centercrop: 'fitCenter', aspectfill: 'aspectFit', scaleaspectfill: 'scaleAspectFit' }

/** Switches an image from "fill and crop" to "fit the whole image", and notes its fields once. */
function fixImage(o: any) {
	stats.images++
	if (!stats.shape) stats.shape = Object.entries(o).map(([k, v]) => `${k}:${typeof v === 'object' ? (v === null ? 'null' : Array.isArray(v) ? 'list' : 'obj') : typeof v === 'string' ? String(v).slice(0, 18) : String(v)}`).join(', ').slice(0, 700)
	for (const k of Object.keys(o)) {
		const v = o[k]
		if (typeof v === 'string' && FILL.test(v) && /mode|fit|scale|resize|crop|content/i.test(k)) {
			o[k] = FIT_FOR[v.toLowerCase().replace(/_/g, '_')] ?? 'contain'
			stats.changed++
		} else if (typeof v === 'boolean' && /crop|fill|cover/i.test(k) && v) {
			o[k] = false
			stats.changed++
		}
	}
}

function walk(v: any, depth: number) {
	if (!v || typeof v !== 'object' || depth > 5) return
	if (Array.isArray(v)) {
		for (const x of v.slice(0, 30)) walk(x, depth + 1)
		return
	}
	if (isImageInfo(v)) fixImage(v)
	for (const k of Object.keys(v)) {
		const x = v[k]
		if (x && typeof x === 'object') walk(x, depth + 1)
	}
}

const hooked = new WeakSet<object>()
function hookRowManager(RowManager: any) {
	const proto = RowManager?.prototype
	if (!proto || typeof proto.generate !== 'function' || hooked.has(proto)) return
	hooked.add(proto)
	stats.chat = 'hooked'
	cleanups.push(
		after(proto, 'generate', (result: any) => {
			try {
				const m = result?.message
				if (m && typeof m === 'object') {
					stats.rows++
					for (const key of ['attachments', 'embeds', 'media', 'mediaItems', 'mosaic', 'images'])
						if (m[key]) walk(m[key], 0)
				}
			} catch {}
			return result
		}),
	)
}

/**
 * Discord works out each picture's on-screen box in JavaScript (sanitizeMediaDimension) before the
 * native chat draws it. When that box has a different shape from the picture, the picture gets
 * zoomed in and cropped to fill it. Here the box keeps the box's size limits but takes the
 * picture's real shape, so it fits whole.
 */
function numPair(o: any): [number, number] | null {
	if (o && typeof o === 'object' && typeof o.width === 'number' && typeof o.height === 'number' && o.width > 0 && o.height > 0) return [o.width, o.height]
	return null
}
function fitBox(srcW: number, srcH: number, boxW: number, boxH: number): [number, number] {
	const scale = Math.min(boxW / srcW, boxH / srcH)
	return [Math.max(1, Math.round(srcW * scale)), Math.max(1, Math.round(srcH * scale))]
}
const brief = (v: any) => {
	try {
		return JSON.stringify(v, (_k, x) => (typeof x === 'function' ? 'fn' : x))?.slice(0, 160) ?? String(v)
	} catch {
		return typeof v
	}
}
function hookSizer(exports: any) {
	const key = typeof exports?.default === 'function' ? 'default' : typeof exports?.sanitizeMediaDimension === 'function' ? 'sanitizeMediaDimension' : null
	if (!key) {
		stats.sizer = `odd exports: ${Object.keys(exports ?? {}).join(',')}`
		return
	}
	stats.sizer = 'hooked'
	cleanups.push(
		instead(exports, key, function (this: any, args: any[], orig: any) {
			const out = orig.apply(this, args)
			try {
				stats.sized++
				if (!stats.sizerIO) stats.sizerIO = `in ${brief(args)} → out ${brief(out)}`
				// The picture's real size: an object with width/height, or the first two numbers given.
				const src = numPair(args[0]) ?? (typeof args[0] === 'number' && typeof args[1] === 'number' ? ([args[0], args[1]] as [number, number]) : null)
				const box = numPair(out)
				if (src && box) {
					const [w, h] = fitBox(src[0], src[1], box[0], box[1])
					if (Math.abs(w / h - src[0] / src[1]) < Math.abs(box[0] / box[1] - src[0] / src[1])) {
						stats.refit++
						return { ...out, width: w, height: h }
					}
				}
			} catch {}
			return out
		}),
	)
}

/** Records what Discord's image list for a message looks like (single pictures and mosaics). */
function hookAttachments(exports: any) {
	const key = typeof exports?.default === 'function' ? 'default' : Object.keys(exports ?? {}).find(k => typeof exports[k] === 'function')
	if (!key) return
	stats.attach = 'hooked'
	cleanups.push(
		after(exports, key, (out: any) => {
			try {
				if (!stats.attachShape && out) {
					const first = Array.isArray(out) ? out[0] : out
					stats.attachShape = `${Array.isArray(out) ? `list of ${out.length}` : typeof out}: ${brief(first)}`
				}
				walk(out, 0)
			} catch {}
			return out
		}),
	)
}

function Settings() {
	const [, tick] = React.useState(0)
	React.useEffect(() => {
		const t = setInterval(() => tick(x => x + 1), 1500)
		return () => clearInterval(t)
	}, [])
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, gap: 16 } },
		h(D.Text, { variant: 'text-md/normal' }, 'Wide and tall images in chat show in their real shape instead of zoomed in and cropped. Reopen a chat to see it on older messages.'),
		h(
			D.Text,
			{ variant: 'text-xs/normal', color: 'text-muted' },
			`Sizing: ${stats.sizer} · sized: ${stats.sized} · reshaped: ${stats.refit}${stats.sizerIO ? ` · ${stats.sizerIO}` : ''} · images list: ${stats.attach}${stats.attachShape ? ` (${stats.attachShape})` : ''} · chat: ${stats.chat} · rows: ${stats.rows} · images: ${stats.images} · changed: ${stats.changed}${stats.shape ? ` · image info: ${stats.shape}` : ''}${stats.errors.length ? ` · problems: ${stats.errors.join(' | ')}` : ''}`,
		),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		safely('sizer', () => {
			cleanups.push(getModuleWithImportedPath('modules/messages/native/renderer/sanitizeMediaDimension.tsx', (e: any) => safely('sizer hook', () => hookSizer(e))) as unknown as () => unknown)
		})
		safely('attachments', () => {
			cleanups.push(
				getModuleWithImportedPath('modules/messages/native/renderer/transformMessageAttachments.tsx', (e: any) => safely('attachments hook', () => hookAttachments(e))) as unknown as () => unknown,
			)
		})
		safely('chat lookup', () => {
			const [direct] = lookupModule(withName('RowManager')) as any
			if (direct) hookRowManager(direct)
			const [ns] = lookupModule(withDefaultExport(withName('RowManager'))) as any
			if (ns?.default) hookRowManager(ns.default)
		})
		safely('chat', () => {
			cleanups.push(waitForModules(withName('RowManager'), (e: any) => safely('chat hook', () => hookRowManager(e))) as unknown as () => unknown)
			cleanups.push(waitForModules(withDefaultExport(withName('RowManager')), (e: any) => safely('chat hook', () => hookRowManager(e?.default))) as unknown as () => unknown)
		})
	},
	stop() {
		for (const c of cleanups.splice(0)) {
			try {
				c()
			} catch {}
		}
	},
})
