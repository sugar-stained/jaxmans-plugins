/**
 * Shop Search: search Discord Shop items by name. Reads the items Discord has already loaded for the
 * Shop (CollectiblesCategoryStore) and opens Discord's own product sheet when you tap one. Nothing
 * is bought or changed by the plugin. JavaScript and Discord components only (Android and iOS).
 */

import { ActionSheetActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { BottomSheet } from '@valenced/externals/gorhom'
import { after, before } from '@valenced/patcher'
import { React, ReactNative } from '@valenced/react'
import { lookupGeneratedIconComponent } from '@valenced/utils/discord'

const h = React.createElement as any
const D: any = Design

let CategoryStore: any
let openProduct: any
let status = 'Open the Shop in Discord once so its items load, then search here.'
const cleanups: Array<() => unknown> = []

type Item = { name: string; summary: string; type: string; category: string; product: any; categoryObj: any }

const TYPE_NAMES: Record<string, string> = {
	'0': 'Avatar decoration', '1': 'Profile effect', '2': 'Nameplate', '1000': 'Bundle', '3000': 'Variants',
}

function valuesOf(x: any): any[] {
	if (!x) return []
	if (Array.isArray(x)) return x
	if (x instanceof Map) return [...x.values()]
	if (typeof x === 'object') return Object.values(x)
	return []
}

/** Every product the Shop has loaded, with its category. */
function allItems(): Item[] {
	const s = CategoryStore
	if (!s) return []
	let cats: any[] = []
	for (const get of [() => s.categories, () => s.getCategories?.(), () => s.getCategoriesMap?.(), () => s.allCategories]) {
		try {
			const v = valuesOf(get())
			if (v.length) { cats = v; break }
		} catch {}
	}
	const seen = new Set<string>()
	const out: Item[] = []
	for (const c of cats) {
		for (const p of valuesOf(c?.products)) {
			const id = String(p?.skuId ?? p?.sku_id ?? p?.id ?? p?.name)
			if (!p?.name || seen.has(id)) continue
			seen.add(id)
			out.push({
				name: String(p.name),
				summary: String(p.summary ?? ''),
				type: TYPE_NAMES[String(p.type)] ?? '',
				category: String(c?.name ?? ''),
				product: p,
				categoryObj: c,
			})
		}
	}
	return out
}

let linkHandlers: Record<string, any> = {}

/** Before Discord loads its item sheet, open the item the way a Shop link does (discord.com/shop#itemSkuId=…). */
function openViaShopLink(item: Item): boolean {
	const sku = item.product?.skuId ?? item.product?.sku_id ?? item.product?.id
	if (!sku) return false
	const url = `https://discord.com/shop#itemSkuId=${sku}`
	for (const [name, mod] of Object.entries(linkHandlers)) {
		const fns = [mod?.default, mod?.handleURL, mod?.handleIncomingURL, mod?.handleSupportedURL].filter(f => typeof f === 'function')
		for (const fn of fns) {
			try {
				const r = fn(url)
				if (r === false) continue
				status = `Opened through ${name}.`
				return true
			} catch {}
		}
	}
	// Last resort: hand Discord its own Shop link, which it opens in the app.
	try {
		ReactNative.Linking.openURL(`discord://-/shop#itemSkuId=${sku}`)
		status = 'Opened through a Shop link.'
		return true
	} catch {}
	return false
}

let shopNav: any = null
let openerCalledAt = 0

/**
 * Discord only loads its item sheet the first time something opens an item. The Shop screen can
 * open an item by itself when it's given one to show (that's how Shop links work), so the item is
 * handed to the open Shop screen. That makes Discord load its sheet and show the item, with no
 * need to tap a Shop item first.
 */
function openThroughShopScreen(item: Item) {
	const sku = item.product?.skuId ?? item.product?.sku_id
	const askedAt = Date.now()
	if (shopNav && sku) {
		try {
			shopNav.setParams({ initialProductSkuId: sku, productSkuId: sku, itemSkuId: sku, skuId: sku })
		} catch {}
	}
	setTimeout(() => {
		// The Shop screen showed it itself.
		if (openerCalledAt >= askedAt) return finishShopParam()
		// The sheet got loaded but nothing opened it yet, so open it the normal way.
		if (openerFn()) {
			open(item)
			return finishShopParam()
		}
		finishShopParam()
		if (!openViaShopLink(item)) status = `Couldn’t open items yet (shop screen ${shopNav ? 'found' : 'not found'}).`
	}, 700)
}
function finishShopParam() {
	// Clear it again so the same item can be opened a second time.
	setTimeout(() => {
		try {
			shopNav?.setParams({ initialProductSkuId: undefined, productSkuId: undefined, itemSkuId: undefined, skuId: undefined })
		} catch {}
	}, 1500)
}
function openerFn(): any {
	const fn = typeof openProduct === 'function' ? openProduct : openProduct?.default ?? openProduct?.openProductDetailsActionSheet
	return typeof fn === 'function' ? fn : null
}

function open(item: Item) {
	const fn = typeof openProduct === 'function' ? openProduct : openProduct?.default ?? openProduct?.openProductDetailsActionSheet
	if (typeof fn !== 'function') {
		try {
			;(ActionSheetActionCreators as any).hideActionSheet?.('shop-search')
		} catch {}
		openThroughShopScreen(item)
		return
	}
	const attempts = [
		() => fn({ product: item.product, category: item.categoryObj, analyticsLocations: [], analyticsSource: 'search' }),
		() => fn(item.product, item.categoryObj),
		() => fn({ skuId: item.product?.skuId, product: item.product }),
	]
	for (const a of attempts) {
		try {
			a()
			return
		} catch (e) {
			status = `Opening failed: ${e}`
		}
	}
}

function Search({ inSheet = false }: { inSheet?: boolean } = {}) {
	const [q, setQ] = React.useState('')
	const [, tick] = React.useState(0)
	React.useEffect(() => {
		const t = setInterval(() => tick(x => x + 1), 1500)
		return () => clearInterval(t)
	}, [])
	const items = allItems()
	const query = q.trim().toLowerCase()
	const words = query.split(/\s+/).filter(Boolean)
	const results = words.length
		? items.filter(it => {
				const hay = `${it.name} ${it.summary} ${it.category} ${it.type}`.toLowerCase()
				return words.every(w => hay.includes(w))
			})
		: items
	const shown = results.slice(0, 80)
	const Scroll: any = inSheet ? ((BottomSheet as any)?.BottomSheetScrollView ?? ReactNative.ScrollView) : ReactNative.ScrollView
	return h(
		Scroll,
		{ contentContainerStyle: { padding: 16, paddingBottom: 48 }, keyboardShouldPersistTaps: 'handled' },
		h(
			D.Stack,
			{ spacing: 16 },
			inSheet ? h(D.BottomSheetTitleHeader, { title: 'Search the Shop' }) : null,
			h(D.TextInput, {
				placeholder: 'Search the Shop (name, category, type)',
				value: q,
				onChange: setQ,
				isClearable: true,
				autoCapitalize: 'none',
				autoCorrect: false,
			}),
			items.length
				? h(
						D.TableRowGroup,
						{ title: words.length ? `${results.length} found` : `${items.length} items` },
						...shown.map((it, i) =>
							h(D.TableRow, {
								key: `${i}-${it.name}`,
								label: it.name,
								subLabel: [it.type, it.category].filter(Boolean).join(' · ') || undefined,
								arrow: true,
								onPress: () => open(it),
							}),
						),
					)
				: h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, 'No Shop items loaded yet. Open the Shop in Discord once, then come back.'),
			results.length > shown.length
				? h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, `Showing the first ${shown.length}. Type more to narrow it down.`)
				: null,
			h(D.Text, { variant: 'text-xs/normal', color: 'text-muted' }, `Status: ${status}${headerStatus ? ` · ${headerStatus}` : ''}${heartInfo ? ` · ${heartInfo}` : ''} · top bar: ${Object.entries(seen).map(([k, v]) => `${k} ${v}`).join(', ') || 'nothing loaded'}`),
		),
	)
}

function SearchSheet() {
	return h(D.ActionSheet, { scrollable: true, startExpanded: true }, h(Search, { inSheet: true }))
}

const openSearch = () =>
	(ActionSheetActionCreators as any).openLazy(Promise.resolve({ default: SearchSheet }), 'shop-search', {}, 'stack')

/** Discord's own icon button with Discord's magnifying glass, same style as the Shop's heart button. */
function SearchButton() {
	const Icon: any = lookupGeneratedIconComponent('MagnifyingGlassIcon') ?? lookupGeneratedIconComponent('SearchIcon')
	// Discord's smallest IconButton is a bit taller than the Shop's heart and menu, so it's scaled down
	// to their 30-point size and nudged down to line up with them.
	return h(
		ReactNative.View,
		{ style: { width: 30, height: 30, marginTop: 8, alignItems: 'center', justifyContent: 'center' } },
		h(
			ReactNative.View,
			{ style: { transform: [{ scale: 0.84 }] } },
			h(D.IconButton, {
				icon: Icon ? h(Icon, {}) : undefined,
				variant: 'secondary',
				size: 'sm',
				accessibilityLabel: 'Search the Shop',
				onPress: openSearch,
			}),
		),
	)
}

let headerStatus = ''
let buttonPlaced = false
let heartInfo = ''

/** Puts the search button in front of whatever the Shop shows on the right of its top bar. */
function patchHeader(result: any) {
	if (!result || typeof result !== 'object') return result
	const key = ['headerRight', 'trailing', 'right'].find(k => typeof result[k] === 'function' || React.isValidElement(result[k]))
	if (!key) {
		headerStatus = `Shop header looks different: ${Object.keys(result).join(', ')}`
		return result
	}
	const original = result[key]
	headerStatus = 'Search button is in the Shop ✓'
	buttonPlaced = true
	return {
		...result,
		[key]: (...args: any[]) =>
			h(
				ReactNative.View,
				{ style: { flexDirection: 'row', alignItems: 'center', gap: 8 } },
				h(SearchButton),
				typeof original === 'function' ? original(...args) : original,
			),
	}
}

/**
 * Backup route: the Shop's top-bar heart (wishlist) button. The hearts on item cards get a product;
 * the top-bar one doesn't, so only that one gets the search button next to it.
 */
function patchHeart(exports: any) {
	const target = typeof exports?.default === 'function' ? [exports, 'default'] : exports?.default?.type ? [exports.default, 'type'] : null
	if (!target) {
		heartInfo = `heart: ${Object.keys(exports ?? {}).join(',')}`
		return
	}
	let props: any = null
	cleanups.push(
		before(target[0], target[1], (args: any) => {
			props = args?.[0] ?? null
			return args
		}),
		after(target[0], target[1], (result: any) => {
			const p = props ?? {}
			const onCard = p.product || p.skuId || p.sku || p.item || p.collectible
			heartInfo = `heart props: ${Object.keys(p).join(',') || 'none'}`
			if (onCard || buttonPlaced || !React.isValidElement(result)) return result
			headerStatus = 'Search button is next to the Shop heart ✓'
			return h(ReactNative.View, { style: { flexDirection: 'row', alignItems: 'center', gap: 8 } }, h(SearchButton), result)
		}),
	)
}

/** Which top-bar pieces loaded and drew, for the status line. */
const seen: Record<string, string> = {}

/**
 * The Shop's top bar is orbs pill, heart, menu. Discord has moved these between components across
 * versions, so every candidate is hooked; the search button goes after the first one that draws
 * (preferring the orbs pill), and only once per screen.
 */
function hookTopBarPiece(name: string, place: 'after' | 'before', skip?: (props: any) => boolean) {
	return (exports: any) => {
		const target = typeof exports?.default === 'function' ? [exports, 'default'] : exports?.default?.type ? [exports.default, 'type'] : null
		seen[name] = target ? 'loaded' : `odd exports: ${Object.keys(exports ?? {}).join(',')}`
		if (!target) return
		let props: any = null
		cleanups.push(
			before(target[0], target[1], (args: any) => {
				props = args?.[0] ?? null
				return args
			}),
			after(target[0], target[1], (result: any) => {
				seen[name] = 'drawn'
				if (!React.isValidElement(result) || (skip && skip(props ?? {}))) return result
				if (owner && owner !== name) return result
				owner = name
				headerStatus = `Search button is in the Shop top bar (next to ${name}) ✓`
				const parts = place === 'after' ? [result, h(SearchButton, { key: 'shop-search' })] : [h(SearchButton, { key: 'shop-search' }), result]
				return h(ReactNative.View, { style: { flexDirection: 'row', alignItems: 'center', gap: 8 } }, ...parts)
			}),
		)
	}
}
let owner: string | null = null

/**
 * Only the Shop: Discord builds the Shop's top bar (orbs, heart, menu) as the screen's headerRight,
 * set through the Shop screen's own navigation. So the search button is added to whatever
 * headerRight that navigation gets, which never touches profiles or anywhere else.
 */
const hookedNavs = new WeakSet<object>()
function addSearchToHeaderRight(orig: any) {
	if (orig?.__shopSearch) return orig
	const wrapped = (props: any) =>
		h(
			ReactNative.View,
			{ style: { flexDirection: 'row', alignItems: 'center', gap: 8 } },
			h(SearchButton, { key: 'shop-search' }),
			typeof orig === 'function' ? orig(props) : orig ?? null,
		)
	wrapped.__shopSearch = true
	return wrapped
}
function hookNav(nav: any) {
	if (!nav || typeof nav.setOptions !== 'function' || hookedNavs.has(nav)) return
	hookedNavs.add(nav)
	const orig = nav.setOptions
	try {
		nav.setOptions = function (opts: any) {
			if (opts && typeof opts === 'object') {
				seen['shop options'] = Object.keys(opts).join('/') || 'empty'
				if ('headerRight' in opts) {
					opts = { ...opts, headerRight: addSearchToHeaderRight(opts.headerRight) }
					headerStatus = 'Search button is in the Shop top bar ✓'
				}
			}
			return orig.call(this, opts)
		}
	} catch (e) {
		seen['shop nav'] = `locked (${String(e).slice(0, 40)})`
	}
}
function hookShopScreen(exports: any) {
	const target = typeof exports?.default === 'function' ? [exports, 'default'] : exports?.default?.type ? [exports.default, 'type'] : null
	seen['shop screen'] = target ? 'loaded' : `odd exports: ${Object.keys(exports ?? {}).join(',')}`
	if (!target) return
	cleanups.push(
		before(target[0], target[1], (args: any) => {
			const props = args?.[0]
			if (props?.navigation) {
				seen['shop screen'] = 'open'
				hookNav(props.navigation)
				shopNav = props.navigation
				seen['shop params'] = Object.keys(props.route?.params ?? {}).join('/') || 'none'
			} else seen['shop screen'] = `no navigation (${Object.keys(props ?? {}).join(',')})`
			return args
		}),
	)
}

export default plugin({
	SettingsComponent: Search,
	start() {
		cleanups.push(
			getModuleWithImportedPath('modules/collectibles/CollectiblesCategoryStore.tsx', (e: any) => {
				CategoryStore = e?.default ?? e
				status = 'Ready. Search away.'
			}) as unknown as () => unknown,
			...['handleSupportedURL', 'handleURL', 'handleIncomingURL'].map(n =>
				getModuleWithImportedPath(`modules/links/native/${n}.tsx`, (e: any) => {
					linkHandlers[n] = e
				}) as unknown as () => unknown,
			),
			getModuleWithImportedPath('modules/collectibles/native/openProductDetailsActionSheet.tsx', (e: any) => {
				openProduct = e
				const key = typeof e?.default === 'function' ? 'default' : typeof e?.openProductDetailsActionSheet === 'function' ? 'openProductDetailsActionSheet' : null
				if (key)
					cleanups.push(
						before(e, key, (args: any) => {
							openerCalledAt = Date.now()
							return args
						}),
					)
			}) as unknown as () => unknown,
			getModuleWithImportedPath('modules/user_settings/shop/native/CollectiblesShopScreen.tsx', hookShopScreen) as unknown as () => unknown,


			getModuleWithImportedPath('modules/collectibles/native/useCollectiblesShopHeader.tsx', (e: any) => {
				const keys = Object.keys(e ?? {}).filter(k => typeof e[k] === 'function')
				const k = keys.includes('default') ? 'default' : keys.find(n => /header/i.test(n)) ?? keys[0]
				if (k) cleanups.push(after(e, k, patchHeader))
				else headerStatus = 'Shop header code not found'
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
