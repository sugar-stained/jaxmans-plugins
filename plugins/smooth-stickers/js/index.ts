/**
 * Smooth Stickers: the sticker picker lags because every animated sticker on screen plays at once.
 * This keeps animated stickers still inside the picker only, using Discord's own sticker component
 * with its animation turned off. Hold a sticker (Discord's own preview) to see it move, and stickers
 * in chat still animate as normal. Works the same on Android and iOS.
 */

import { Design } from '@valenced/discord/design'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { before } from '@valenced/patcher'
import { React } from '@valenced/react'

const h = React.createElement as any
const D: any = Design

const ID = 'jaxman.smoothstickers'
type Data = { animate: boolean }
const storage = getJsonStorage<Data>(pluginStoragePathFor(ID, 'settings.json'), { default: { animate: true } })
/** On: animated stickers still move in the picker, just loaded lighter. Off: they sit still. */
const animateOn = () => (storage.cache as Data | undefined)?.animate !== false
const pauseOn = () => !animateOn()

/**
 * Lighter loading: animated stickers are decoded frame by frame, and the cost grows with the
 * image's pixels. The picker shows them small, so they're asked for at a size that still looks
 * sharp in a picker cell instead of full size. Same sticker, same animation, far less work.
 */
const PICKER_SIZE = 160

/** True for anything drawn inside a sticker picker row. */
const InPicker = React.createContext(false)

// Discord's sticker component reads different names in different versions, so all of them are set.
const STILL = { animate: false, shouldAnimate: false, disableAnimation: true, disableAnimations: true, autoplay: false, autoPlay: false }

const seen = { rows: 0, stickers: 0, lottie: 0, props: '', urls: 0, flags: 0, rowShape: '', utils: '' }

/** True while Discord is building the sticker picker (its list data or one of its rows). */
let building = 0

/** Animated sticker links become their still version: Discord's CDN serves the first frame. */
function stillUrl(u: string): string {
	if (!/\/stickers\//.test(u)) return u
	if (animateOn()) {
		const light = u.replace(/([?&]size=)(\d+)/, (m, k, n) => (Number(n) > PICKER_SIZE ? `${k}${PICKER_SIZE}` : m))
		const out2 = /[?&]size=/.test(light) || !/\.(png|gif|webp)(\?|$)/.test(light) ? light : light + (light.includes('?') ? '&' : '?') + `size=${PICKER_SIZE}`
		if (out2 !== u) seen.urls++
		return out2
	}
	let out = u.replace(/passthrough=true/g, 'passthrough=false')
	if (!/passthrough=/.test(out) && /\.(png|gif|webp)(\?|$)/.test(out)) out += (out.includes('?') ? '&' : '?') + 'passthrough=false'
	if (out !== u) seen.urls++
	return out
}

const ANIM_KEY = /^(animate|animated|shouldAnimate|isAnimated|autoPlay|autoplay|playing|isPlaying|animateSticker|animateStickers|shouldAnimateSticker)$/

/** Turns off animation flags and swaps animated links, in props Discord hands to its picker views. */
function stillValue(v: any, depth: number): any {
	if (depth > 5 || v === null || v === undefined) return v
	if (typeof v === 'string') return stillUrl(v)
	if (Array.isArray(v)) return v.length > 400 ? v : v.map(x => stillValue(x, depth + 1))
	if (typeof v !== 'object' || React.isValidElement(v) || typeof v.then === 'function') return v
	const proto = Object.getPrototypeOf(v)
	if (proto !== Object.prototype && proto !== null) return v
	let changed = false
	const out: any = {}
	for (const k of Object.keys(v)) {
		let nv = v[k]
		if (pauseOn() && ANIM_KEY.test(k) && nv === true) {
			nv = false
			seen.flags++
		} else nv = stillValue(nv, depth + 1)
		if (nv !== v[k]) changed = true
		out[k] = nv
	}
	return changed ? out : v
}

/** Walks what a picker row draws and makes every view's props still. */
function stillTree(el: any, depth = 0): any {
	if (!React.isValidElement(el) || depth > 6) return el
	const props: any = (el as any).props ?? {}
	const next: any = {}
	let changed = false
	for (const k of Object.keys(props)) {
		if (k === 'children') continue
		const v = props[k]
		const nv = pauseOn() && ANIM_KEY.test(k) && v === true ? ((seen.flags++), false) : stillValue(v, 1)
		if (nv !== v) {
			next[k] = nv
			changed = true
		}
	}
	const kids = props.children
	let newKids = kids
	if (kids !== undefined) {
		const arr = React.Children.toArray(kids)
		const mapped = arr.map(k => stillTree(k, depth + 1))
		if (mapped.some((m, i) => m !== arr[i])) {
			newKids = mapped
			changed = true
		}
	}
	if (!changed) return el
	return Array.isArray(newKids) ? React.cloneElement(el, next, ...newKids) : React.cloneElement(el, next, newKids)
}

const typeName = (t: any): string => (typeof t === 'string' ? t : t?.displayName ?? t?.name ?? t?.type?.name ?? t?.render?.name ?? '?')
function shape(el: any, depth = 0): string {
	if (!React.isValidElement(el) || depth > 3) return ''
	const p: any = (el as any).props ?? {}
	const kids = React.Children.toArray(p.children).map(k => shape(k, depth + 1)).filter(Boolean)
	return `${typeName((el as any).type)}[${Object.keys(p).filter(k => k !== 'children').join(',')}]${kids.length ? `(${kids.slice(0, 4).join(' ')})` : ''}`
}

/** Runs a Discord function with "building the picker" turned on. */
function wrapBuilding(obj: any, key: string, after?: (out: any) => any) {
	const orig = obj[key]
	if (typeof orig !== 'function') return
	const wrapped = function (this: any, ...a: any[]) {
		building++
		try {
			const out = orig.apply(this, a)
			return after ? after(out) : out
		} finally {
			building--
		}
	}
	Object.assign(wrapped, orig)
	obj[key] = wrapped
	cleanups.push(() => {
		if (obj[key] === wrapped) obj[key] = orig
	})
}

/** Discord's sticker helpers: while the picker is being built, nothing animates and links are still. */
function hookUtils(exports: any) {
	for (const k of Object.keys(exports ?? {})) {
		const fn = exports[k]
		if (typeof fn !== 'function') continue
		if (/^shouldAnimate/i.test(k)) {
			seen.utils += `${k} `
			const orig = fn
			const w = function (this: any, ...a: any[]) {
				return building > 0 && pauseOn() ? false : orig.apply(this, a)
			}
			Object.assign(w, orig)
			exports[k] = w
			cleanups.push(() => {
				if (exports[k] === w) exports[k] = orig
			})
		} else if (/(Asset|Sticker|Media)(Url|URL|Src|Source)/.test(k)) {
			seen.utils += `${k} `
			const orig = fn
			const w = function (this: any, ...a: any[]) {
				const out = orig.apply(this, a)
				return building > 0 ? stillValue(out, 0) : out
			}
			Object.assign(w, orig)
			exports[k] = w
			cleanups.push(() => {
				if (exports[k] === w) exports[k] = orig
			})
		}
	}
}
const cleanups: Array<() => unknown> = []

/** The function to patch for a component export, whether plain or wrapped in React.memo. */
function target(exports: any): [any, string] | null {
	const d = exports?.default
	if (typeof d === 'function') return [exports, 'default']
	if (d && typeof d.type === 'function') return [d, 'type']
	if (d && typeof d.render === 'function') return [d, 'render']
	return null
}

function hookRow(exports: any) {
	const t = target(exports)
	if (!t) return
	wrapBuilding(t[0], t[1], out => {
		seen.rows++
		if (!seen.rowShape) seen.rowShape = shape(out).slice(0, 500)
		return h(InPicker.Provider, { value: true }, stillTree(out))
	})
}

/** Discord's sticker: when it's in the picker, ask it to stay still. */
function hookSticker(exports: any) {
	const t = target(exports)
	if (!t) return
	cleanups.push(
		before(t[0], t[1], (args: any) => {
			// Always called, so the hook order never changes between renders.
			const inPicker = React.useContext(InPicker)
			const p = args?.[0]
			if (!seen.props && p && typeof p === 'object') seen.props = Object.keys(p).join(', ')
			if (!inPicker || !pauseOn() || !p || typeof p !== 'object') return args
			seen.stickers++
			return [{ ...p, ...STILL }, ...args.slice(1)]
		}),
	)
}

/** Lottie (the moving vector stickers): kept on their first frame in the picker. */
function hookLottie(exports: any) {
	const t = target(exports)
	if (!t) return
	cleanups.push(
		before(t[0], t[1], (args: any) => {
			const inPicker = React.useContext(InPicker)
			const p = args?.[0]
			if (!inPicker || !pauseOn() || !p || typeof p !== 'object') return args
			seen.lottie++
			return [{ ...p, autoPlay: false, autoplay: false, loop: false, speed: 0, progress: 0 }, ...args.slice(1)]
		}),
	)
}

function Settings() {
	const saved = storage.use() as Data | undefined
	const [, tick] = React.useState(0)
	React.useEffect(() => {
		const t = setInterval(() => tick(x => x + 1), 1000)
		return () => clearInterval(t)
	}, [])
	const on = saved?.animate !== false
	return h(
		D.Stack,
		{ spacing: 16, style: { padding: 16 } },
		h(
			D.TableRowGroup,
			{ title: 'Sticker picker' },
			h(D.TableSwitchRow, {
				label: 'Animated stickers',
				subLabel: on
					? 'On: stickers move, but load lighter so the picker stays smooth.'
					: 'Off: stickers sit still in the picker. Hold one to see it move. Chat is not affected.',
				value: on,
				onValueChange: (v: boolean) => storage.set({ animate: v }),
			}),
		),
		h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, 'Close and reopen the sticker picker after changing this.'),
		h(
			D.Text,
			{ variant: 'text-xs/normal', color: 'text-muted' },
			seen.rows
				? `Picker rows: ${seen.rows} · stickers changed: ${seen.urls} · flags: ${seen.flags} · helpers: ${seen.utils || 'none'} · row: ${seen.rowShape}`
				: 'Open the sticker picker once, then come back here to check it’s working.',
		),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		cleanups.push(getModuleWithImportedPath('modules/stickers/native/StickerPickerListRow.tsx', hookRow) as unknown as () => unknown)
		cleanups.push(getModuleWithImportedPath('modules/stickers/native/Sticker.tsx', hookSticker) as unknown as () => unknown)
		cleanups.push(getModuleWithImportedPath('modules/stickers/native/NativeLottieView.tsx', hookLottie) as unknown as () => unknown)
		for (const path of ['modules/stickers/StickersUtils.tsx', 'modules/stickers/native/StickersUtils.tsx'])
			cleanups.push(getModuleWithImportedPath(path, hookUtils) as unknown as () => unknown)
		cleanups.push(
			getModuleWithImportedPath('modules/stickers/native/useStickerPickerListData.tsx', (e: any) => {
				const t = target(e)
				if (t) wrapBuilding(t[0], t[1], out => stillValue(out, 0))
			}) as unknown as () => unknown,
		)
	},
	stop() {
		for (const c of cleanups.splice(0)) {
			try {
				c()
			} catch {}
		}
	},
})
