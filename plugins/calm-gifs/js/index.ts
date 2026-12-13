/**
 * Calm GIFs: GIFs that bots post (welcome cards, reaction GIFs, game results) can make chat lag,
 * especially on older phones. As those messages arrive, their GIFs are swapped for a still first
 * frame from Discord's own image server, or asked for at a smaller size so they cost less to play.
 * Only on your phone; nobody else is affected. JavaScript only, so it works on Android and iOS.
 */

import { Design } from '@valenced/discord/design'
import { onAnyFluxEventDispatched } from '@valenced/discord/flux'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { React, ReactNative } from '@valenced/react'

const ID = 'jaxman.calmgifs'
const h = React.createElement as any
const D: any = Design

type Mode = 'still' | 'smaller'
type Data = { mode: Mode; everyone: boolean; webhooks: boolean }
const DEFAULTS: Data = { mode: 'still', everyone: false, webhooks: true }
const storage = getJsonStorage<Data>(pluginStoragePathFor(ID, 'settings.json'), { default: DEFAULTS })
const data = (): Data => ({ ...DEFAULTS, ...((storage.cache as Data | undefined) ?? {}) })

/** Discord marks moving media with this flag on attachments and embed images. */
const ANIMATED_FLAG = 1 << 5
/** In "smaller" mode, GIFs are decoded at most this wide or tall. */
const SMALL = 240

const isGifUrl = (u: any) => typeof u === 'string' && /\.gif(\?|#|$)/i.test(u)
/** Only Discord's own image servers can resize or freeze an image. */
const isProxy = (u: any) => typeof u === 'string' && /^https:\/\/(media\.discordapp\.net|images-ext-\d+\.discordapp\.net)\//.test(u)

function setParam(u: string, key: string, value: string): string {
	const re = new RegExp(`([?&])${key}=[^&#]*`)
	if (re.test(u)) return u.replace(re, `$1${key}=${value}`)
	return u + (u.includes('?') ? '&' : '?') + `${key}=${value}`
}

/** The link Discord should load instead, or the same link if it can't be calmed. */
function calmUrl(u: string, w: any, hgt: any, mode: Mode): string {
	if (!isProxy(u)) return u
	if (mode === 'still') return setParam(setParam(u, 'format', 'png'), 'animated', 'false')
	const width = Number(w) || 0
	const height = Number(hgt) || 0
	if (!width || !height || Math.max(width, height) <= SMALL) return setParam(u, 'width', String(SMALL))
	const scale = SMALL / Math.max(width, height)
	return setParam(setParam(u, 'width', String(Math.max(1, Math.round(width * scale)))), 'height', String(Math.max(1, Math.round(height * scale))))
}

let MessageStore: any

/** Whose messages get calmed. */
function covers(m: any, d: Data): boolean {
	if (d.everyone) return true
	// Link previews arrive later as an update without the author, so check the message Discord already has.
	if (!m?.author && m?.id && (m?.channel_id ?? m?.channelId)) {
		try {
			const known = MessageStore?.getMessage?.(String(m.channel_id ?? m.channelId), String(m.id))
			if (known) return covers({ author: known.author, webhook_id: known.webhookId ?? known.webhook_id }, d)
		} catch {}
	}
	if (m?.author?.bot) return true
	if (d.webhooks && (m?.webhook_id || m?.webhookId)) return true
	return false
}

/** A calmed copy of one embed image (image, thumbnail), or the same object if it isn't a GIF. */
function calmMedia(media: any, d: Data): any {
	if (!media || typeof media !== 'object') return media
	const animated = isGifUrl(media.url) || isGifUrl(media.proxy_url ?? media.proxyURL) || (Number(media.flags) & ANIMATED_FLAG) !== 0
	if (!animated) return media
	const proxy = media.proxy_url ?? media.proxyURL
	const next: any = { ...media }
	if (isProxy(proxy)) {
		const calmed = calmUrl(proxy, media.width, media.height, d.mode)
		if (media.proxy_url !== undefined) next.proxy_url = calmed
		if (media.proxyURL !== undefined) next.proxyURL = calmed
	} else if (isProxy(media.url)) next.url = calmUrl(media.url, media.width, media.height, d.mode)
	if (d.mode === 'still' && media.flags !== undefined) next.flags = Number(media.flags) & ~ANIMATED_FLAG
	return next
}

function calmEmbed(e: any, d: Data): any {
	if (!e || typeof e !== 'object') return e
	// Tenor and Giphy GIFs are really looping videos with a still preview: show the preview.
	if (d.mode === 'still' && (e.type === 'gifv' || e.type === 'GIFV') && e.thumbnail) {
		const still: any = { ...e, type: 'image', image: e.thumbnail }
		delete still.video
		delete still.thumbnail
		return still
	}
	let changed = false
	const out: any = { ...e }
	for (const k of ['image', 'thumbnail']) {
		if (!e[k]) continue
		const c = calmMedia(e[k], d)
		if (c !== e[k]) {
			out[k] = c
			changed = true
		}
	}
	return changed ? out : e
}

function calmAttachment(a: any, d: Data): any {
	if (!a || typeof a !== 'object') return a
	const gif = /image\/gif/i.test(a.content_type ?? a.contentType ?? '') || isGifUrl(a.filename) || isGifUrl(a.url)
	if (!gif) return a
	const next: any = calmMedia({ ...a, flags: a.flags ?? ANIMATED_FLAG }, d)
	if (a.flags === undefined) delete next.flags
	if (d.mode === 'still') {
		if (next.content_type !== undefined) next.content_type = 'image/png'
		if (next.contentType !== undefined) next.contentType = 'image/png'
	}
	return next
}

/** A calmed copy of a message, or the same message if nothing in it needed changing. */
function calmMessage(m: any, d: Data): any {
	if (!m || typeof m !== 'object' || !covers(m, d)) return m
	let changed = false
	const out: any = { ...m }
	if (Array.isArray(m.embeds)) {
		const embeds = m.embeds.map((e: any) => calmEmbed(e, d))
		if (embeds.some((e: any, i: number) => e !== m.embeds[i])) {
			out.embeds = embeds
			changed = true
		}
	}
	if (Array.isArray(m.attachments)) {
		const atts = m.attachments.map((a: any) => calmAttachment(a, d))
		if (atts.some((a: any, i: number) => a !== m.attachments[i])) {
			out.attachments = atts
			changed = true
		}
	}
	return changed ? out : m
}

const cleanups: Array<() => unknown> = []

function Settings() {
	const s = { ...DEFAULTS, ...((storage.use() as Data | undefined) ?? {}) }
	const set = (patch: Partial<Data>) => storage.set({ ...data(), ...patch }, true as any)
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, gap: 16 } },
		h(
			D.TableRadioGroup,
			{ title: 'GIFs from bots', value: s.mode, onChange: (v: Mode) => set({ mode: v }) },
			h(D.TableRadioRow, { label: 'Still', subLabel: 'Show the first frame only. Lightest.', value: 'still' }),
			h(D.TableRadioRow, { label: 'Smaller', subLabel: 'Keep them moving, but load them small.', value: 'smaller' }),
		),
		h(
			D.TableRowGroup,
			{ title: 'Whose GIFs' },
			h(D.TableSwitchRow, { label: 'Webhooks too', subLabel: 'Messages posted by integrations', value: s.webhooks, onValueChange: (v: boolean) => set({ webhooks: v }) }),
			h(D.TableSwitchRow, { label: 'Everyone', subLabel: 'Calm GIFs from people too, not just bots', value: s.everyone, onValueChange: (v: boolean) => set({ everyone: v }) }),
		),
		h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, 'Reopen a chat after changing these. Only you see the difference.'),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		storage.get().catch(() => {})
		cleanups.push(
			getModuleWithImportedPath('stores/MessageStore.tsx', (e: any) => {
				MessageStore = e?.default ?? e
			}) as unknown as () => unknown,
			onAnyFluxEventDispatched((p: any) => {
				try {
					const t = String(p?.type ?? '')
					if (!/MESSAGE|SEARCH/.test(t)) return p
					const d = data()
					if (p.message && typeof p.message === 'object') {
						const m = calmMessage(p.message, d)
						if (m !== p.message) p.message = m
					}
					if (Array.isArray(p.messages)) {
						p.messages = p.messages.map((m: any) => (Array.isArray(m) ? m.map((x: any) => calmMessage(x, d)) : calmMessage(m, d)))
					}
				} catch {}
				return p
			}) as unknown as () => unknown,
		)
	},
	stop() {
		MessageStore = undefined
		for (const c of cleanups.splice(0)) {
			try {
				c()
			} catch {}
		}
	},
})
