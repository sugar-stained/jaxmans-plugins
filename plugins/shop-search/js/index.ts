/**
 * Shop Search: search Discord Shop items by name. Reads the items Discord has already loaded for the
 * Shop (CollectiblesCategoryStore) and opens Discord's own product sheet when you tap one. Nothing
 * is bought or changed by the plugin. JavaScript and Discord components only (Android and iOS).
 */

import { Design } from '@valenced/discord/design'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { React, ReactNative } from '@valenced/react'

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

function open(item: Item) {
	const fn = typeof openProduct === 'function' ? openProduct : openProduct?.default ?? openProduct?.openProductDetailsActionSheet
	if (typeof fn !== 'function') {
		status = `Couldn’t open items yet (opener: ${Object.keys(openProduct ?? {}).join(', ') || 'not loaded'}). Open any Shop item once, then try again.`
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

function Search() {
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
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, paddingBottom: 48 }, keyboardShouldPersistTaps: 'handled' },
		h(
			D.Stack,
			{ spacing: 16 },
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
			h(D.Text, { variant: 'text-xs/normal', color: 'text-muted' }, `Status: ${status}`),
		),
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
			getModuleWithImportedPath('modules/collectibles/native/openProductDetailsActionSheet.tsx', (e: any) => {
				openProduct = e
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
