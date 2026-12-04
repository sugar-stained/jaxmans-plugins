/**
 * Birthdays: save friends' birthdays and get a reminder inside Discord on the day.
 * Everything stays on this phone (JSON storage). JavaScript and Discord components only, so it runs
 * the same on Android and iOS.
 */

import { ActionSheetActionCreators, AlertActionCreators, ToastActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { BottomSheet } from '@valenced/externals/gorhom'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { React, ReactNative } from '@valenced/react'

const ID = 'jaxman.birthdays'
const h = React.createElement as any
const D: any = Design
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

type Entry = { userId: string; name: string; month: number; day: number }
type Data = { list: Entry[]; shown: Record<string, string> }
const storage = getJsonStorage<Data>(pluginStoragePathFor(ID, 'birthdays.json'), {
	default: { list: [], shown: {} },
})
const data = (): Data => ({ list: [], shown: {}, ...((storage.cache as Data | undefined) ?? {}) })

// Discord's own stores, for the friends list and names.
let UserStore: any
let RelationshipStore: any
const cleanups: Array<() => unknown> = []

function displayName(userId: string, fallback = 'Unknown'): string {
	const u = UserStore?.getUser?.(userId)
	return u?.globalName || u?.global_name || u?.username || fallback
}

function friends(): Array<{ id: string; name: string; username: string }> {
	const ids: string[] = RelationshipStore?.getFriendIDs?.() ?? []
	return ids
		.map(id => {
			const u = UserStore?.getUser?.(id)
			return { id, name: displayName(id, id), username: u?.username ?? '' }
		})
		.sort((a, b) => a.name.localeCompare(b.name))
}

function todayKey(d = new Date()) {
	return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}

/** Days from today until the next time this month/day comes round (0 = today). */
function daysUntil(e: Entry): number {
	const now = new Date()
	const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
	let next = new Date(now.getFullYear(), e.month - 1, e.day)
	if (next < today) next = new Date(now.getFullYear() + 1, e.month - 1, e.day)
	return Math.round((next.getTime() - today.getTime()) / 86400000)
}

function whenText(e: Entry) {
	const n = daysUntil(e)
	const date = `${MONTHS[e.month - 1]} ${e.day}`
	return n === 0 ? `${date} · today 🎂` : n === 1 ? `${date} · tomorrow` : `${date} · in ${n} days`
}

/** Accepts "3/14", "03-14", "3 14", "Mar 14", "14 March". */
function parseDate(text: string): { month: number; day: number } | null {
	const t = text.trim().toLowerCase()
	let month = 0
	let day = 0
	const nums = t.match(/^(\d{1,2})\s*[\/\-. ]\s*(\d{1,2})$/)
	if (nums) {
		month = +nums[1]
		day = +nums[2]
	} else {
		const mi = MONTHS.findIndex(m => t.includes(m.toLowerCase()))
		const d = t.match(/\d{1,2}/)
		if (mi >= 0 && d) {
			month = mi + 1
			day = +d[0]
		}
	}
	if (month < 1 || month > 12 || day < 1) return null
	const max = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
	return day <= max ? { month, day } : null
}

function toast(text: string) {
	try {
		;(ToastActionCreators as any).open({ key: 'birthdays-toast', content: text })
	} catch {
		try {
			;(ToastActionCreators as any).open('birthdays-toast', { text })
		} catch {}
	}
}

const openSheet = (component: any, key: string) =>
	(ActionSheetActionCreators as any).openLazy(Promise.resolve({ default: component }), key, {}, 'stack')
const closeSheet = (key: string) => {
	try {
		;(ActionSheetActionCreators as any).hideActionSheet?.(key)
	} catch {}
}

const Sheet = (title: string, subtitle: string | undefined, ...children: any[]) => {
	const Scroll: any = (BottomSheet as any)?.BottomSheetScrollView ?? ReactNative.ScrollView
	return h(
		D.ActionSheet,
		{ scrollable: true, startExpanded: true },
		h(
			Scroll,
			{ contentContainerStyle: { paddingBottom: 48 }, showsVerticalScrollIndicator: false, keyboardShouldPersistTaps: 'handled' },
			h(D.BottomSheetTitleHeader, { title, subtitle }),
			h(D.Stack, { spacing: 16 }, ...children),
		),
	)
}

// ------------------------------------------------------------------ add / edit

function DateAlert({ userId, name }: { userId: string; name: string }) {
	const existing = data().list.find(e => e.userId === userId)
	const [text, setText] = React.useState(existing ? `${existing.month}/${existing.day}` : '')
	const parsed = parseDate(text)
	const key = 'birthdays-date'
	const save = () => {
		if (!parsed) return
		const d = data()
		const list = d.list.filter(e => e.userId !== userId)
		list.push({ userId, name, ...parsed })
		storage.set({ list })
		AlertActionCreators.dismissAlert(key)
		toast(`Saved ${name}’s birthday: ${MONTHS[parsed.month - 1]} ${parsed.day}`)
	}
	return h(D.AlertModal, {
		title: `${name}’s birthday`,
		content: 'Month and day, like 3/14 or Mar 14.',
		extraContent: h(D.TextInput, {
			placeholder: 'MM/DD',
			value: text,
			onChange: setText,
			autoFocus: true,
			isClearable: true,
			status: text && !parsed ? 'error' : 'default',
			errorMessage: text && !parsed ? 'That isn’t a real date.' : undefined,
		}),
		actions: h(
			D.Stack,
			{ spacing: 8 },
			h(D.AlertActionButton, { text: 'Save', variant: 'primary', disabled: !parsed, onPress: save }),
			h(D.AlertActionButton, { text: 'Cancel', variant: 'secondary', onPress: () => AlertActionCreators.dismissAlert(key) }),
		),
	})
}
const askDate = (userId: string, name: string) =>
	AlertActionCreators.openAlert('birthdays-date', h(DateAlert, { userId, name }))

function PickFriendSheet() {
	const [q, setQ] = React.useState('')
	const all = React.useMemo(friends, [])
	const query = q.trim().toLowerCase()
	const shown = (query ? all.filter(f => f.name.toLowerCase().includes(query) || f.username.toLowerCase().includes(query)) : all).slice(0, 60)
	return Sheet(
		'Pick a friend',
		all.length ? `${all.length} friends` : 'Your friends list hasn’t loaded yet.',
		h(D.TextInput, { placeholder: 'Search friends', value: q, onChange: setQ, isClearable: true, autoCapitalize: 'none' }),
		shown.length
			? h(
					D.TableRowGroup,
					null,
					...shown.map(f =>
						h(D.TableRow, {
							key: f.id,
							label: f.name,
							subLabel: f.username && f.username !== f.name ? f.username : undefined,
							arrow: true,
							onPress: () => {
								closeSheet('birthdays-pick')
								askDate(f.id, f.name)
							},
						}),
					),
				)
			: h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, 'No friends match that.'),
	)
}

// ------------------------------------------------------------------ reminder

function checkToday() {
	const d = data()
	const key = todayKey()
	const due = d.list.filter(e => daysUntil(e) === 0 && d.shown[e.userId] !== key)
	if (!due.length) return
	const names = due.map(e => displayName(e.userId, e.name))
	const shown = { ...d.shown }
	for (const e of due) shown[e.userId] = key
	storage.set({ shown })
	const text =
		names.length === 1
			? `It’s ${names[0]}’s birthday today!`
			: `It’s ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}’s birthday today!`
	AlertActionCreators.openAlert(
		'birthdays-today',
		h(D.AlertModal, {
			title: '🎂 Birthday today',
			content: `${text} Don’t forget to wish them a happy birthday.`,
			actions: h(D.AlertActionButton, {
				text: 'Got it',
				variant: 'primary',
				onPress: () => AlertActionCreators.dismissAlert('birthdays-today'),
			}),
		}),
	)
}

// ------------------------------------------------------------------ settings

function Settings() {
	const saved = storage.use() as Data | undefined
	const list = [...(saved?.list ?? [])].sort((a, b) => daysUntil(a) - daysUntil(b))
	const remove = (e: Entry) => {
		storage.set({ list: data().list.filter(x => x.userId !== e.userId) })
		toast(`Removed ${e.name}`)
	}
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, paddingBottom: 48 } },
		h(
			D.Stack,
			{ spacing: 16 },
			h(D.Button, {
				text: 'Add a birthday',
				variant: 'primary',
				onPress: () => openSheet(PickFriendSheet, 'birthdays-pick'),
			}),
			list.length
				? h(
						D.TableRowGroup,
						{ title: 'Coming up' },
						...list.map(e =>
							h(
								D.ContextMenu,
								{
									key: e.userId,
									title: displayName(e.userId, e.name),
									triggerOnLongPress: true,
									items: [
										{ label: 'Change date', action: () => askDate(e.userId, displayName(e.userId, e.name)) },
										{ label: 'Remove', variant: 'destructive', action: () => remove(e) },
									],
								},
								(props: any) =>
									h(D.TableRow, {
										...props,
										label: displayName(e.userId, e.name),
										subLabel: whenText(e),
										onPress: () => askDate(e.userId, displayName(e.userId, e.name)),
									}),
							),
						),
					)
				: h(
						D.Text,
						{ variant: 'text-sm/normal', color: 'text-muted' },
						'No birthdays yet. Tap Add a birthday to pick a friend. You’ll get a reminder in Discord on the day.',
					),
			list.length
				? h(D.Text, { variant: 'text-xs/normal', color: 'text-muted' }, 'Tap to change the date · hold to remove')
				: null,
		),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		cleanups.push(
			getModuleWithImportedPath('stores/UserStore.tsx', (e: any) => {
				UserStore = e?.default ?? e
			}) as unknown as () => unknown,
			getModuleWithImportedPath('stores/RelationshipStore.tsx', (e: any) => {
				RelationshipStore = e?.default ?? e
			}) as unknown as () => unknown,
		)
		// Check a little after startup (so Discord is ready), then every half hour in case the day changes.
		const first = setTimeout(() => storage.get().then(checkToday, checkToday), 8000)
		const every = setInterval(checkToday, 30 * 60 * 1000)
		cleanups.push(
			() => clearTimeout(first),
			() => clearInterval(every),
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
