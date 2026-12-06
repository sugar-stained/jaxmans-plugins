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
import { React, ReactNative } from '@valenced/react'

const h = React.createElement as any
const D: any = Design

const stats = { icons: 0, opened: 0, store: 'waiting', props: '', errors: [] as string[] }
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
	const raw = a?.userIds ?? a?.participants ?? a?.users ?? a?.connectedUserIds ?? []
	const list = raw instanceof Set ? [...raw] : Array.isArray(raw) ? raw : typeof raw === 'object' ? Object.keys(raw) : []
	return list.map((x: any) => (typeof x === 'string' ? x : x?.userId ?? x?.user_id ?? x?.id)).filter(Boolean)
}

function activityName(a: any): string {
	const id = a?.applicationId ?? a?.application_id ?? a?.application?.id
	return a?.application?.name ?? (id && appStore()?.getApplication?.(id)?.name) ?? 'Activity'
}

function avatarUrl(u: any, guildId?: string): string | null {
	try {
		const url = u?.getAvatarURL?.(guildId, 64)
		if (typeof url === 'string') return url
	} catch {}
	if (u?.avatar) return `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64`
	return null
}

function PlayersSheet({ channelId, guildId }: { channelId: string; guildId?: string }) {
	const [, tick] = React.useState(0)
	// Keeps the list current while the sheet is open.
	React.useEffect(() => {
		const t = setInterval(() => tick(x => x + 1), 2000)
		return () => clearInterval(t)
	}, [])
	const list = activitiesIn(channelId)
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

function openPlayers(channelId: string, guildId?: string) {
	stats.opened++
	;(ActionSheetActionCreators as any).openLazy(Promise.resolve({ default: PlayersSheet }), 'activity-players', { channelId, guildId }, 'stack')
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
			if (!out || !channelId) return out
			stats.icons++
			const guildId = channel?.guild_id ?? channel?.guildId ?? p.guildId
			const open = () => openPlayers(channelId, guildId)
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

function Settings() {
	const [, tick] = React.useState(0)
	React.useEffect(() => {
		const t = setInterval(() => tick(x => x + 1), 1500)
		return () => clearInterval(t)
	}, [])
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, gap: 16 } },
		h(D.Text, { variant: 'text-md/normal' }, 'When a channel has an activity running (like Wordle), its icon shows on the right of the channel in the list. Tap or hold that icon to see who’s playing.'),
		h(
			D.Text,
			{ variant: 'text-xs/normal', color: 'text-muted' },
			`Activities: ${stats.store} · icons seen: ${stats.icons} · lists opened: ${stats.opened}${stats.props ? ` · icon info: ${stats.props}` : ''}${stats.errors.length ? ` · problems: ${stats.errors.join(' | ')}` : ''}`,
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
				}) as unknown as () => unknown,
			)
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
