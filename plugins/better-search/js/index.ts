/**
 * Better Search: more filters for Discord's message search.
 *
 * - Type -has:image (or link, file, embed, video, sound, sticker, poll) in a search to leave those
 *   messages out. Discord's own search supports "doesn't have", the app just never offered it.
 * - Type -has:spoiler to hide messages with spoiler text or spoiler media, or has:spoiler to only
 *   show them. Discord's search can't filter spoilers, so those are removed from the results.
 * - Or turn any of these on in the settings so every search uses them.
 *
 * Works the same on Android and iOS.
 */

import { Design } from '@valenced/discord/design'
import { onAnyFluxEventDispatched } from '@valenced/discord/flux'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { ToastActionCreators } from '@valenced/discord/actions'
import { React, ReactNative } from '@valenced/react'
import { lookupGeneratedIconComponent } from '@valenced/utils/discord'

const ID = 'jaxman.bettersearch'
const h = React.createElement as any
const D: any = Design

const TYPES = [
	['image', 'Images'],
	['video', 'Videos'],
	['link', 'Links'],
	['file', 'Files'],
	['embed', 'Embeds'],
	['sticker', 'Stickers'],
	['sound', 'Voice messages and audio'],
	['poll', 'Polls'],
] as const
type Spoilers = 'show' | 'hide' | 'only'
type Data = { exclude: string[]; hideSpoilers: boolean; spoilers?: Spoilers; voiceOnly?: boolean }
const storage = getJsonStorage<Data>(pluginStoragePathFor(ID, 'settings.json'), { default: { exclude: [], hideSpoilers: false } })
const data = (): Data => ({ exclude: [], hideSpoilers: false, ...((storage.cache as Data | undefined) ?? {}) })
const spoilerSetting = (d: Data): Spoilers => d.spoilers ?? (d.hideSpoilers ? 'hide' : 'show')
const setSpoilers = (v: Spoilers) => {
	const d = data()
	storage.set({ ...d, spoilers: v, hideSpoilers: v === 'hide' })
}

const stats = { searches: 0, hidden: 0, menu: 0 }
/** How the latest search wants spoilers handled: hide them, keep only them, or leave them. */
let spoilerMode: 'hide' | 'only' | null = null
/** Only voice messages in the latest search. */
let voiceOnly = false

const TOKEN = /(^|\s)(-?)has:(\w+)(?=\s|$)/gi

/** Rewrites a message search address: typed -has: filters and saved settings go to Discord's own filter. */
function rewriteSearchUrl(url: string): string {
	const [base, qs = ''] = url.split('?')
	const params = qs.split('&').filter(Boolean).map(p => {
		const i = p.indexOf('=')
		return i < 0 ? [p, ''] : [p.slice(0, i), p.slice(i + 1)]
	})
	const dec = (v: string) => {
		try {
			return decodeURIComponent(v.replace(/\+/g, ' '))
		} catch {
			return v
		}
	}
	const has = new Set(params.filter(([k]) => k === 'has').map(([, v]) => dec(v)))
	const s = data()
	for (const t of s.exclude) if (!has.has(t)) has.add(`-${t}`)
	const sp = spoilerSetting(s)
	spoilerMode = sp === 'show' ? null : sp
	voiceOnly = !!s.voiceOnly
	// Voice messages are audio files, so Discord can narrow it down first.
	if (voiceOnly) {
		has.delete('-sound')
		has.add('sound')
	}

	const out: string[][] = []
	for (const [k, v] of params) {
		if (k === 'has') continue
		if (k === 'content') {
			let text = dec(v)
			text = text.replace(TOKEN, (_m, lead, neg, type) => {
				const t = String(type).toLowerCase()
				if (t === 'spoiler') spoilerMode = neg ? 'hide' : 'only'
				else if (TYPES.some(([id]) => id === t)) {
					has.delete(neg ? t : `-${t}`)
					has.add(neg ? `-${t}` : t)
				} else return _m
				return lead
			})
			text = text.replace(/\s+/g, ' ').trim()
			if (text) out.push([k, encodeURIComponent(text)])
			continue
		}
		out.push([k, v])
	}
	// "has image" and "doesn't have image" can't both be asked for.
	for (const t of [...has]) if (!t.startsWith('-') && has.has(`-${t}`)) has.delete(`-${t}`)
	for (const t of has) out.push(['has', encodeURIComponent(t)])
	stats.searches++
	return `${base}?${out.map(([k, v]) => `${k}=${v}`).join('&')}`
}

/** Spoiler text (||like this||) or a spoilered image, video or file. */
function hasSpoiler(m: any): boolean {
	if (!m || typeof m !== 'object') return false
	if (typeof m.content === 'string' && /\|\|[\s\S]+?\|\|/.test(m.content)) return true
	for (const a of m.attachments ?? []) {
		if (typeof a?.filename === 'string' && a.filename.startsWith('SPOILER_')) return true
		if (((a?.flags ?? 0) & 8) !== 0 || a?.spoiler === true) return true
	}
	for (const c of m.components ?? []) if (c?.spoiler === true || (c?.items ?? []).some((i: any) => i?.spoiler)) return true
	return false
}

/** Search results can be single messages or groups of messages around a hit. */
function resultMessage(r: any): any {
	if (Array.isArray(r)) return r.find(x => x?.hit) ?? r[0]
	return r
}

/** Discord marks voice messages with a flag on the message. */
const isVoice = (m: any) => (((m?.flags ?? 0) & 8192) !== 0) || (m?.attachments ?? []).some((a: any) => a?.waveform || ((a?.flags ?? 0) & 8192) !== 0)

const filtering = () => !!spoilerMode || voiceOnly

function filterResults(list: any[]): any[] {
	if (!filtering()) return list
	const keep = list.filter(r => {
		const m = resultMessage(r)
		if (voiceOnly && !isVoice(m)) return false
		if (!spoilerMode) return true
		const s = hasSpoiler(m)
		return spoilerMode === 'hide' ? !s : s
	})
	stats.hidden += list.length - keep.length
	return keep
}

/** Finds the list of found messages in a search result event and filters it. */
function filterPayload(p: any): any {
	if (!filtering() || !p || typeof p !== 'object') return p
	let changed = false
	for (const key of ['messages', 'results', 'searchResults']) {
		const v = p[key]
		if (Array.isArray(v) && v.length && v.some(r => resultMessage(r)?.id && 'content' in (resultMessage(r) ?? {}))) {
			p[key] = filterResults(v)
			changed = true
		}
	}
	if (!changed && p.result && typeof p.result === 'object') filterPayload(p.result)
	return p
}

const cleanups: Array<() => unknown> = []

function hookRequests() {
	const XHR: any = (globalThis as any).XMLHttpRequest
	if (!XHR?.prototype?.open) return
	const orig = XHR.prototype.open
	XHR.prototype.open = function (this: any, method: string, url: any, ...rest: any[]) {
		try {
			if (typeof url === 'string' && /\/messages\/search(\?|\/|$)/.test(url)) url = rewriteSearchUrl(url)
		} catch {}
		return orig.call(this, method, url, ...rest)
	}
	cleanups.push(() => {
		XHR.prototype.open = orig
	})
}

/** Two Discord switches: hide spoilers, or only show spoilers (never both). */
function spoilerRows(cur: Spoilers) {
	return [
		h(D.TableSwitchRow, {
			key: 'hide',
			label: 'Hide spoilers',
			subLabel: 'Leaves out messages with spoiler text or spoiler images and videos.',
			value: cur === 'hide',
			onValueChange: (v: boolean) => setSpoilers(v ? 'hide' : 'show'),
		}),
		h(D.TableSwitchRow, {
			key: 'only',
			label: 'Only show spoilers',
			subLabel: 'Shows just the messages that have spoilers.',
			value: cur === 'only',
			onValueChange: (v: boolean) => setSpoilers(v ? 'only' : 'show'),
		}),
	]
}

/** The Spoilers filter shown in Discord's search, under its own filters. */
function SearchSpoilerFilter() {
	const saved = (storage.use() as Data | undefined) ?? data()
	stats.menu++
	return h(
		ReactNative.View,
		{ style: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 16 } },
		h(D.TableRowGroup, { title: 'Spoilers' }, ...spoilerRows(spoilerSetting({ exclude: [], hideSpoilers: false, ...saved }))),
	)
}

const toast = (text: string) => {
	try {
		;(ToastActionCreators as any).open('bettersearch', { text })
	} catch {}
}
const icon = (...names: string[]) => {
	for (const n of names) {
		const c = lookupGeneratedIconComponent(n as any)
		if (c) return c
	}
	return undefined
}

/** Our filters, in the same shape as Discord's own "Filter results..." items. */
function ourMenuItems(template: any): any[] {
	const d = data()
	const sp = spoilerSetting(d)
	const make = (label: string, iconNames: string[], on: boolean, action: () => void) => {
		const IconComponent = icon(...iconNames) ?? template?.IconComponent
		return { ...(template ?? {}), label: on ? `${label} (on)` : label, IconComponent, action, variant: 'default' }
	}
	const after = (msg: string) => toast(`${msg} Search again to update the results.`)
	const items = [
		make('Has a spoiler', ['EyeIcon'], sp === 'only', () => {
			setSpoilers(sp === 'only' ? 'show' : 'only')
			after(sp === 'only' ? 'Showing everything.' : 'Only messages with spoilers.')
		}),
		make('Hide spoilers', ['EyeSlashIcon', 'EyeIcon'], sp === 'hide', () => {
			setSpoilers(sp === 'hide' ? 'show' : 'hide')
			after(sp === 'hide' ? 'Spoilers are back.' : 'Spoilers hidden.')
		}),
		make('Has a voice message', ['MicrophoneIcon', 'VoiceNormalIcon'], !!d.voiceOnly, () => {
			storage.set({ ...data(), voiceOnly: !d.voiceOnly })
			after(d.voiceOnly ? 'Showing everything.' : 'Only voice messages.')
		}),
	]
	if (sp !== 'show' || d.voiceOnly || d.exclude.length)
		items.push({
			...make('Clear extra filters', ['XSmallIcon', 'CloseSmallIcon', 'CircleXIcon'], false, () => {
				storage.set({ ...data(), spoilers: 'show', hideSpoilers: false, voiceOnly: false, exclude: [] })
				after('Extra filters cleared.')
			}),
			variant: 'destructive',
		})
	return items
}

/** Finds Discord's "Filter results..." menu in what a search component draws and adds our items. */
function addToMenu(el: any, depth = 0): any {
	if (!React.isValidElement(el) || depth > 8) return null
	const props: any = (el as any).props ?? {}
	const items = props.items
	if (Array.isArray(items) && items.length && 'title' in props) {
		const flat = items.flat()
		if (flat.some((i: any) => i?.__betterSearch)) return el
		const template = flat.find((i: any) => i && typeof i === 'object' && 'label' in i)
		if (!template) return null
		const ours = ourMenuItems(template).map(i => ({ ...i, __betterSearch: true }))
		stats.menu++
		// Grouped menus get our items as their own group; flat menus get them at the end.
		const next = Array.isArray(items[0]) ? [...items, ours] : [...items, ...ours]
		return React.cloneElement(el, { items: next })
	}
	const kids = React.Children.toArray(props.children)
	for (let i = 0; i < kids.length; i++) {
		const r = addToMenu(kids[i], depth + 1)
		if (r) {
			if (r === kids[i]) return el
			const out = [...kids]
			out[i] = r
			return React.cloneElement(el, {}, ...out)
		}
	}
	return null
}

function hookMenuOwner(exports: any) {
	const d = exports?.default
	const t: [any, string] | null = typeof d === 'function' ? [exports, 'default'] : d && typeof d.type === 'function' ? [d, 'type'] : null
	if (!t) return
	const orig = t[0][t[1]]
	const wrapped = function (this: any, ...a: any[]) {
		const out = orig.apply(this, a)
		try {
			return addToMenu(out) ?? out
		} catch {
			return out
		}
	}
	Object.assign(wrapped, orig)
	t[0][t[1]] = wrapped
	cleanups.push(() => {
		if (t[0][t[1]] === wrapped) t[0][t[1]] = orig
	})
}

function hookFilterMenu(exports: any) {
	const d = exports?.default
	const t: [any, string] | null = typeof d === 'function' ? [exports, 'default'] : d && typeof d.type === 'function' ? [d, 'type'] : null
	if (!t) return
	const orig = t[0][t[1]]
	const wrapped = function (this: any, ...a: any[]) {
		const out = orig.apply(this, a)
		if (out == null) return out
		return h(React.Fragment, null, out, h(SearchSpoilerFilter, { key: 'bs-spoilers' }))
	}
	Object.assign(wrapped, orig)
	t[0][t[1]] = wrapped
	cleanups.push(() => {
		if (t[0][t[1]] === wrapped) t[0][t[1]] = orig
	})
}

function Settings() {
	const saved = (storage.use() as Data | undefined) ?? data()
	const s = { exclude: [], hideSpoilers: false, ...saved } as Data
	const [, tick] = React.useState(0)
	React.useEffect(() => {
		const t = setInterval(() => tick(x => x + 1), 1000)
		return () => clearInterval(t)
	}, [])
	const toggle = (t: string, on: boolean) => storage.set({ ...s, exclude: on ? [...new Set([...s.exclude, t])] : s.exclude.filter(x => x !== t) })
	return h(
		ReactNative.ScrollView,
		null,
		h(
			D.Stack,
			{ spacing: 16, style: { padding: 16 } },
			h(
				D.TableRowGroup,
				{ title: 'Always leave out of search' },
				...TYPES.map(([id, label]) =>
					h(D.TableSwitchRow, { key: id, label, value: s.exclude.includes(id), onValueChange: (v: boolean) => toggle(id, v) }),
				),
			),
			h(
				D.TableRowGroup,
				{ title: 'Spoilers' },
				...spoilerRows(spoilerSetting(s)),
			),
			h(
				D.TableRowGroup,
				{ title: 'Voice messages' },
				h(D.TableSwitchRow, {
					label: 'Only voice messages',
					value: !!s.voiceOnly,
					onValueChange: (v: boolean) => storage.set({ ...data(), voiceOnly: v }),
				}),
			),
			h(
				D.TableRowGroup,
				{ title: 'For one search' },
				h(D.TableRow, { label: 'Type -has:image', subLabel: 'Works with image, video, link, file, embed, sticker, sound and poll.' }),
				h(D.TableRow, { label: 'Type -has:spoiler', subLabel: 'Hides spoilers. Type has:spoiler to only see spoilers.' }),
			),
			h(
				D.Text,
				{ variant: 'text-xs/normal', color: 'text-muted' },
				stats.searches || stats.menu ? `Searches changed: ${stats.searches} · spoiler results hidden: ${stats.hidden} · filters in the search menu: ${stats.menu ? 'yes' : 'no'}` : 'Search something, then come back here to check it’s working.',
			),
		),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		hookRequests()
		for (const path of [
			'modules/search/native/components/layout/autocomplete/SearchFilterButton.tsx',
			'modules/search/native/components/layout/SearchScreenSearchBar.tsx',
			'modules/search/native/components/layout/SearchBar.tsx',
		])
			cleanups.push(getModuleWithImportedPath(path, hookMenuOwner) as unknown as () => unknown)
		cleanups.push(
			onAnyFluxEventDispatched(p => {
				const t = String((p as any)?.type ?? '')
				if (filtering() && /SEARCH/.test(t)) filterPayload(p)
				return p
			}),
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
