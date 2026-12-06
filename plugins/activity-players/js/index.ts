/**
 * Activity Players: see who's in an activity (like Wordle) from the channel list.
 *
 * Desktop shows who's playing an activity in a channel; mobile only shows the activity's icon.
 * Tap or hold that icon to open a Discord sheet listing everyone in it. The list comes from
 * what Discord already knows, so nothing extra is sent anywhere.
 *
 * JavaScript and Discord components only, so it works on Android and iOS.
 */

import { ActionSheetActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { lookupModule } from '@valenced/modules/finders'
import { withProps } from '@valenced/modules/finders/filters'
import { after, before } from '@valenced/patcher'
import { React, ReactNative } from '@valenced/react'

const h = React.createElement as any
const D: any = Design

const stats = { icons: 0, opened: 0, store: 'waiting', props: '', menu: '', storeFns: '', sample: '', errors: [] as string[] }
const cleanups: Array<() => unknown> = []
let activities: any = null

function safely(label: string, fn: () => void) {
	try {
		fn()
	} catch (e: any) {
		stats.errors.push(`${label}: ${String(e?.message ?? e).slice(0, 100)}`)
	}
}

const find = (...props: string[]) => {
	try {
		const [m] = lookupModule((withProps as any)(...props)) as any
		return m ?? null
	} catch {
		return null
	}
}
let users: any = null
let apps: any = null
const userStore = () => (users ??= find('getUser', 'getCurrentUser'))
const appStore = () => (apps ??= find('getApplication', 'getGuildApplication') ?? find('getApplication'))

/** Activities running in a channel, from Discord's own activities store. */
function activitiesIn(channelId: string): any[] {
	const s = activities?.default ?? activities
	if (!s) return []
	for (const fn of ['getEmbeddedActivitiesForChannel', 'getEmbeddedActivitiesForChannelIncludingHidden']) {
		try {
			const r = s[fn]?.(channelId)
			if (r) return Array.isArray(r) ? r : [...(r.values?.() ?? [])]
		} catch {}
	}
	try {
		const byChannel = s.getEmbeddedActivitiesByChannel?.()
		const r = byChannel?.get?.(channelId) ?? byChannel?.[channelId]
		if (r) return Array.isArray(r) ? r : [...(r.values?.() ?? [])]
	} catch {}
	return []
}

/** Everyone in an activity, however Discord keeps the list. */
function playerIds(a: any): string[] {
	const inner = a?.embeddedActivity ?? a?.activity ?? a?.instance ?? a
	const raw = inner?.userIds ?? inner?.participants ?? inner?.users ?? inner?.connectedUserIds ?? a?.userIds ?? []
	const list = raw instanceof Set ? [...raw] : Array.isArray(raw) ? raw : typeof raw === 'object' ? Object.keys(raw) : []
	return list.map((x: any) => (typeof x === 'string' ? x : x?.userId ?? x?.user_id ?? x?.id)).filter(Boolean)
}

function activityName(a: any): string {
	const inner = a?.embeddedActivity ?? a?.activity ?? a
	const id = a?.applicationId ?? a?.application_id ?? a?.application?.id ?? inner?.applicationId ?? inner?.application_id
	return a?.application?.name ?? a?.name ?? inner?.application?.name ?? (id && appStore()?.getApplication?.(id)?.name) ?? 'Activity'
}

function avatarUrl(u: any, guildId?: string): string | null {
	try {
		const url = u?.getAvatarURL?.(guildId, 64)
		if (typeof url === 'string') return url
	} catch {}
	if (u?.avatar) return `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64`
	return null
}

function PlayersSheet({ channelId, guildId, apps }: { channelId?: string; guildId?: string; apps?: any[] }) {
	const [, tick] = React.useState(0)
	// Keeps the list current while the sheet is open.
	React.useEffect(() => {
		const t = setInterval(() => tick(x => x + 1), 2000)
		return () => clearInterval(t)
	}, [])
	const fromChannel = channelId ? activitiesIn(channelId) : []
	const list = fromChannel.length ? fromChannel : (apps ?? [])
	if (list[0] && !stats.sample) stats.sample = Object.keys(list[0]).join('/')
	return h(
		D.ActionSheet,
		{ scrollable: true },
		h(
			ReactNative.View,
			{ style: { padding: 16, gap: 16 } },
			...(list.length
				? list.map((a, i) => {
						const ids = playerIds(a)
						return h(
							D.TableRowGroup,
							{ key: i, title: `${activityName(a)} · ${ids.length} playing` },
							...(ids.length
								? ids.map(id => {
										const u = userStore()?.getUser?.(id)
										const url = avatarUrl(u, guildId)
										return h(D.TableRow, {
											key: id,
											label: u?.globalName ?? u?.global_name ?? u?.username ?? 'Unknown user',
											subLabel: u?.username && (u.globalName ?? u.global_name) ? `@${u.username}` : undefined,
											icon: url ? h(ReactNative.Image, { source: { uri: url }, style: { width: 32, height: 32, borderRadius: 16 } }) : undefined,
										})
									})
								: [h(D.TableRow, { key: 'none', label: 'No one is in this activity right now' })]),
						)
					})
				: [h(D.TableRowGroup, { key: 'none', title: 'Activities' }, h(D.TableRow, { label: 'No activity running here right now' }))]),
		),
	)
}

function openPlayers(channelId?: string, guildId?: string, apps?: any[]) {
	stats.opened++
	;(ActionSheetActionCreators as any).openLazy(Promise.resolve({ default: PlayersSheet }), 'activity-players', { channelId, guildId, apps }, 'stack')
}

/** The activity icon in a channel row: tapping or holding it opens the player list. */
function hookIcon(exports: any) {
	const d = exports?.default
	const t: [any, string] | null = typeof d === 'function' ? [exports, 'default'] : d && typeof d.type === 'function' ? [d, 'type'] : null
	if (!t) return
	const orig = t[0][t[1]]
	const wrapped = function (this: any, ...a: any[]) {
		const out = orig.apply(this, a)
		try {
			const p = a[0] ?? {}
			if (!stats.props) stats.props = Object.keys(p).join('/')
			const channel = p.channel ?? p.item?.channel
			const channelId = channel?.id ?? p.channelId ?? p.channel_id
			const apps = Array.isArray(p.embeddedApps) ? p.embeddedApps : p.embeddedApps ? [...(p.embeddedApps.values?.() ?? Object.values(p.embeddedApps))] : undefined
			if (!out || (!channelId && !apps?.length)) return out
			stats.icons++
			if (apps?.[0] && !stats.sample) stats.sample = `icon app: ${Object.keys(apps[0]).join('/')}`
			const guildId = channel?.guild_id ?? channel?.guildId ?? p.guildId
			const open = () => openPlayers(channelId, guildId, apps)
			return h(ReactNative.Pressable, { onPress: open, onLongPress: open, hitSlop: 8, accessibilityLabel: 'See who’s playing' }, out)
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

/** Puts "See who's playing" into Discord's channel menu (hold a channel) when an activity is running there. */
function addMenuRow(tree: any, channelId: string, guildId?: string): boolean {
	const list = activitiesIn(channelId)
	const count = list.reduce((n, a) => n + playerIds(a).length, 0)
	const looksLikeRow = (el: any) => React.isValidElement(el) && typeof (el.props as any)?.label === 'string' && typeof (el.props as any)?.onPress === 'function'
	const visit = (el: any): boolean => {
		if (!React.isValidElement(el)) return false
		const kids = (el.props as any)?.children
		if (Array.isArray(kids) && kids.some(looksLikeRow)) {
			if (kids.some((k: any) => k?.key === 'activity-players')) return true
			const RowType = (kids.find(looksLikeRow) as any).type
			kids.unshift(
				h(RowType, {
					key: 'activity-players',
					label: 'See who’s playing',
					subLabel: list.length ? `${list.map(activityName).join(', ')} · ${count} playing` : 'No activity running here right now',
					onPress: () => {
						try {
							;(ActionSheetActionCreators as any).hideActionSheet()
						} catch {}
						setTimeout(() => openPlayers(channelId, guildId), 250)
					},
				}),
			)
			return true
		}
		if (Array.isArray(kids)) return kids.some(visit)
		return visit(kids)
	}
	if (visit(tree)) return true
	// Fallback: the menu is built from smaller pieces, so add our own Discord row group after its header.
	const ourGroup = h(
		D.TableRowGroup,
		{ key: 'activity-players' },
		h(D.TableRow, {
			label: 'See who’s playing',
			subLabel: list.length ? `${list.map(activityName).join(', ')} · ${count} playing` : 'No activity running here right now',
			arrow: true,
			onPress: () => {
				try {
					;(ActionSheetActionCreators as any).hideActionSheet()
				} catch {}
				setTimeout(() => openPlayers(channelId, guildId), 250)
			},
		}),
	)
	const insert = (el: any, depth: number): boolean => {
		if (!React.isValidElement(el) || depth > 6) return false
		const kids = (el.props as any)?.children
		if (Array.isArray(kids)) {
			const els = kids.filter(k => React.isValidElement(k))
			if (els.length >= 2) {
				if (kids.some((k: any) => k?.key === 'activity-players')) return true
				const at = kids.indexOf(els[0]) + 1
				kids.splice(at, 0, ourGroup)
				stats.menu = 'menu ✓ (own group)'
				return true
			}
			return kids.some(k => insert(k, depth + 1))
		}
		return insert(kids, depth + 1)
	}
	return insert(tree, 0)
}

/** Stand-ins for the inner pieces of Discord's channel menu, made once per piece. */
const inners = new WeakMap<any, any>()
function innerFor(Type: any): any {
	let W = inners.get(Type)
	if (W) return W
	W = function ActivityPlayersMenuPiece(props: any) {
		const __apChannelId = props.__apChannelId
		const __apGuildId = props.__apGuildId
		const rest: any = {}
		for (const k of Object.keys(props)) if (k !== '__apChannelId' && k !== '__apGuildId') rest[k] = props[k]
		// Class pieces can't be called directly; leave those as they are.
		if (Type.prototype?.isReactComponent) return h(Type, rest)
		const built = Type(rest)
		try {
			if (addMenuRow(built, __apChannelId, __apGuildId)) {
				if (!stats.menu.includes('own group')) stats.menu = 'menu ✓ (inside)'
			} else if (React.isValidElement(built) && typeof (built as any).type === 'function') {
				// One more level down.
				return h(innerFor((built as any).type), { ...(built as any).props, __apChannelId, __apGuildId })
			} else stats.menu = 'menu: no spot inside'
		} catch {}
		return built
	}
	inners.set(Type, W)
	return W
}

function hookChannelMenu(exports: any) {
	const d = exports?.default
	const t: [any, string] | null = typeof d === 'function' ? [exports, 'default'] : d && typeof d.type === 'function' ? [d, 'type'] : null
	if (!t) return
	let props: any = null
	cleanups.push(
		before(t[0], t[1], (args: any) => {
			props = args?.[0] ?? null
			return args
		}),
		after(t[0], t[1], (result: any) => {
			let out = result
			safely('menu row', () => {
				const channel = props?.channel
				const channelId = channel?.id ?? props?.channelId
				if (!channelId) {
					stats.menu = `menu: no channel (${Object.keys(props ?? {}).join('/')})`
					return
				}
				const guildId = channel?.guild_id ?? props?.guildId
				// Discord's sheet is a wrapper; the rows are built by the piece inside it. Draw that piece
				// through a stand-in so the row can be added to what it builds.
				if (React.isValidElement(result) && typeof (result as any).type === 'function' && !addMenuRow(result, channelId, guildId)) {
					out = h(innerFor((result as any).type), { ...(result as any).props, __apChannelId: channelId, __apGuildId: guildId })
					stats.menu = 'menu: looking inside'
					return
				}
				const ok = addMenuRow(result, channelId, guildId)
				if (!ok) stats.menu = `menu: no spot (${React.isValidElement(result) ? (typeof (result as any).type === 'string' ? (result as any).type : ((result as any).type?.name ?? 'component')) : typeof result})`
				else if (!stats.menu.includes('own group')) stats.menu = 'menu ✓'
			})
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
		h(D.Text, { variant: 'text-md/normal' }, 'When a channel has an activity running (like Wordle), hold the channel in the channel list and tap “See who’s playing”. You can also tap the activity’s icon next to the channel.'),
		h(
			D.Text,
			{ variant: 'text-xs/normal', color: 'text-muted' },
			`Activities: ${stats.store} · icons seen: ${stats.icons} · lists opened: ${stats.opened}${stats.menu ? ` · ${stats.menu}` : ''}${stats.props ? ` · icon info: ${stats.props}` : ''}${stats.storeFns ? ` · store: ${stats.storeFns}` : ''}${stats.sample ? ` · activity info: ${stats.sample}` : ''}${stats.errors.length ? ` · problems: ${stats.errors.join(' | ')}` : ''}`,
		),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		safely('activities', () => {
			cleanups.push(
				getModuleWithImportedPath('modules/activities/EmbeddedActivitiesStore.tsx', (e: any) => {
					activities = e
					stats.store = 'ready'
					try {
						const st = e?.default ?? e
						const names = new Set<string>()
						let o = st
						while (o && o !== Object.prototype) {
							for (const k of Object.getOwnPropertyNames(o)) if (/activit|channel|participant|user/i.test(k) && typeof st[k] === 'function') names.add(k)
							o = Object.getPrototypeOf(o)
						}
						stats.storeFns = [...names].slice(0, 20).join(', ')
					} catch {}
				}) as unknown as () => unknown,
			)
		})
		safely('menu', () => {
			cleanups.push(getModuleWithImportedPath('modules/channel/native/ChannelLongPressActionSheet.tsx', (e: any) => safely('menu hook', () => hookChannelMenu(e))) as unknown as () => unknown)
		})
		safely('icon', () => {
			cleanups.push(getModuleWithImportedPath('modules/guild_sidebar/native/ChannelItemEmbeddedActivities.tsx', (e: any) => safely('icon hook', () => hookIcon(e))) as unknown as () => unknown)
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
