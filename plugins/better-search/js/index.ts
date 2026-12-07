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
	['sound', 'Audio'],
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

const stats = { searches: 0, hidden: 0, menu: 0, rowsHidden: 0, rowProps: {} as Record<string, string>, events: '' }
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
	typedSpoiler = null
	voiceOnly = false

	const out: string[][] = []
	for (const [k, v] of params) {
		if (k === 'has') continue
		if (k === 'content') {
			let text = dec(v)
			text = text.replace(TOKEN, (_m, lead, neg, type) => {
				const t = String(type).toLowerCase()
				if (t === 'spoiler') typedSpoiler = spoilerMode = neg ? 'hide' : 'only'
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

/** What to apply right now: a typed -has:spoiler wins, otherwise the saved choice. */
let typedSpoiler: 'hide' | 'only' | null = null
function currentSpoiler(): 'hide' | 'only' | null {
	if (typedSpoiler) return typedSpoiler
	const sp = spoilerSetting(data())
	return sp === 'show' ? null : sp
}
const currentVoice = () => false
const filtering = () => !!currentSpoiler() || currentVoice()

/** True if a message should stay in search results. */
function keepMessage(m: any): boolean {
	if (!m || typeof m !== 'object') return true
	if (currentVoice() && !isVoice(m)) return false
	const sp = currentSpoiler()
	if (!sp) return true
	const s = hasSpoiler(m)
	return sp === 'hide' ? !s : s
}

function filterResults(list: any[]): any[] {
	if (!filtering()) return list
	const keep = list.filter(r => keepMessage(resultMessage(r)))
	stats.hidden += list.length - keep.length
	return keep
}

const looksLikeMessage = (m: any) => !!m && typeof m === 'object' && typeof m.id === 'string' && ('content' in m || 'attachments' in m) && ('channel_id' in m || 'channelId' in m || 'author' in m)

/** Finds lists of found messages anywhere in a search result event and filters them. */
function filterPayload(p: any, depth = 0): any {
	if (!filtering() || !p || typeof p !== 'object' || depth > 4) return p
	for (const key of Object.keys(p)) {
		const v = p[key]
		if (Array.isArray(v)) {
			if (v.length && v.some(r => looksLikeMessage(resultMessage(r)))) p[key] = filterResults(v)
			else if (v.length && typeof v[0] === 'object') for (const x of v.slice(0, 50)) filterPayload(x, depth + 1)
		} else if (v && typeof v === 'object' && !looksLikeMessage(v)) filterPayload(v, depth + 1)
	}
	return p
}

/** Also hides result rows on screen, so it works however Discord loaded the results. */
const MSG_KEYS = ['message', 'result', 'item', 'searchResult', 'data']
function findMessage(props: any): any {
	if (!props || typeof props !== 'object') return null
	if (looksLikeMessage(props)) return props
	for (const k of MSG_KEYS) {
		const v = props[k]
		if (looksLikeMessage(v)) return v
		if (v && typeof v === 'object') for (const k2 of MSG_KEYS) if (looksLikeMessage(v[k2])) return v[k2]
	}
	return null
}
function hookResultRow(name: string) {
	return (exports: any) => {
		const d = exports?.default
		const t: [any, string] | null = typeof d === 'function' ? [exports, 'default'] : d && typeof d.type === 'function' ? [d, 'type'] : null
		if (!t) return
		const orig = t[0][t[1]]
		const wrapped = function (this: any, ...a: any[]) {
			// Re-draws the row as soon as a filter changes, so there's no need to search again.
			storage.use()
			const props = a[0]
			if (!stats.rowProps[name]) stats.rowProps[name] = Object.keys(props ?? {}).join('/')
			// Discord's own row always runs (its hooks must run every time), then it's hidden if needed.
			const out = orig.apply(this, a)
			if (filtering()) {
				const m = findMessage(props)
				if (m && !keepMessage(m)) {
					stats.rowsHidden++
					return null
				}
			}
			return out
		}
		Object.assign(wrapped, orig)
		t[0][t[1]] = wrapped
		cleanups.push(() => {
			if (t[0][t[1]] === wrapped) t[0][t[1]] = orig
		})
	}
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
	const after = (msg: string) => toast(msg)
	const items = [
		make('Has a spoiler', ['EyeIcon'], sp === 'only', () => {
			setSpoilers(sp === 'only' ? 'show' : 'only')
			after(sp === 'only' ? 'Showing everything.' : 'Only messages with spoilers.')
		}),
		make('Hide spoilers', ['EyeSlashIcon', 'EyeIcon'], sp === 'hide', () => {
			setSpoilers(sp === 'hide' ? 'show' : 'hide')
			after(sp === 'hide' ? 'Spoilers are back.' : 'Spoilers hidden.')
		}),
	]
	if (sp !== 'show' || d.exclude.length)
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
		// Re-draws the filter button when a filter changes, so the menu's "(on)" labels stay right.
		storage.use()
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

/**
 * Every search tab (Messages, Media, Files, Links) gets its results from this one hook. The
 * spoiler filter is applied to that list, so grids have no empty slots, and since it re-runs
 * when a filter changes, results update right away without searching again.
 */
function filteredCopy(v: any, depth = 0): any {
	if (depth > 3 || !v || typeof v !== 'object') return v
	if (Array.isArray(v)) {
		if (v.length && v.some(r => looksLikeMessage(resultMessage(r)))) return filterResults(v)
		return v
	}
	let changed = false
	const out: any = Array.isArray(v) ? [] : { ...v }
	for (const k of Object.keys(v)) {
		const nv = filteredCopy(v[k], depth + 1)
		if (nv !== v[k]) {
			out[k] = nv
			changed = true
		}
	}
	return changed ? out : v
}
/**
 * The same results and filter always give back the same list, so Discord's grid doesn't rebuild
 * itself on every redraw (which made results crawl in).
 */
const memo = new WeakMap<object, { key: string; out: any }>()
function stableFiltered(out: any): any {
	if (!out || typeof out !== 'object') return out
	const key = `${currentSpoiler() ?? ''}|${currentVoice()}`
	const hit = memo.get(out)
	if (hit && hit.key === key) return hit.out
	const res = filteredCopy(out)
	memo.set(out, { key, out: res })
	return res
}
function hookSearchMessages(exports: any) {
	const key = typeof exports?.default === 'function' ? 'default' : Object.keys(exports ?? {}).find(k => /^use/.test(k) && typeof exports[k] === 'function')
	if (!key) return
	const orig = exports[key]
	const wrapped = function (this: any, ...a: any[]) {
		// A hook inside Discord's hook, always called, so filter changes re-draw the results.
		storage.use()
		const out = orig.apply(this, a)
		try {
			return filtering() ? stableFiltered(out) : out
		} catch {
			return out
		}
	}
	Object.assign(wrapped, orig)
	exports[key] = wrapped
	stats.menu = stats.menu || 0
	cleanups.push(() => {
		if (exports[key] === wrapped) exports[key] = orig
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
				{ title: 'For one search' },
				h(D.TableRow, { label: 'Type -has:image', subLabel: 'Works with image, video, link, file, embed, sticker, sound and poll.' }),
				h(D.TableRow, { label: 'Type -has:spoiler', subLabel: 'Hides spoilers. Type has:spoiler to only see spoilers.' }),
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
		cleanups.push(getModuleWithImportedPath('modules/search/native/components/tabs/hooks/useSearchMessages.tsx', hookSearchMessages) as unknown as () => unknown)
		cleanups.push(
			onAnyFluxEventDispatched(p => {
				const t = String((p as any)?.type ?? '')
				if (/SEARCH/.test(t) && !stats.events.includes(t)) stats.events = `${stats.events} ${t}`.trim().slice(-200)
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
