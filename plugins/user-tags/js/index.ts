/**
 * User Tags: like StaffTags, but you choose the tag and who gets it.
 *
 * Hold a message and tap "Tag this person" to give its author a tag with your own text and color.
 * The tag shows next to their name in chat, in the same spot and style Discord uses for its own
 * tags (like BOT). Tags are saved on your phone and only you can see them.
 *
 * JavaScript and Discord components only, so it works on Android and iOS.
 */

import { ActionSheetActionCreators, AlertActionCreators, ToastActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { lookupModule, waitForModules } from '@valenced/modules/finders'
import { withDefaultExport, withName, withProps } from '@valenced/modules/finders/filters'
import { after, before } from '@valenced/patcher'
import { React, ReactNative } from '@valenced/react'

const ID = 'jaxman.usertags'
const SHEET_PATH = 'modules/messages/native/long_press/LongPressMessageActionSheet.tsx'
const h = React.createElement as any
const D: any = Design

type Tag = { text: string; color: string; name?: string }
type Data = { tags: Record<string, Tag>; staff?: boolean; roleColor?: boolean }
const storage = getJsonStorage<Data>(pluginStoragePathFor(ID, 'tags.json'), { default: { tags: {} } })
const tags = (): Record<string, Tag> => (storage.cache as Data | undefined)?.tags ?? {}
const saveTag = (userId: string, tag: Tag | null) => {
	const next: Record<string, Tag> = {}
	for (const [k, v] of Object.entries(tags())) if (k !== userId) next[k] = v
	if (tag) next[userId] = tag
	// Replace instead of merge: Valenced storage merges saves into what's there, which brought removed tags back.
	;(storage as any).set({ ...((storage.cache as Data | undefined) ?? {}), tags: next }, true)
	refreshChat(!!tag)
}

const DEFAULT_COLOR = '#5865f2'
/** Discord's picker hands colors back as numbers; tags store them as #rrggbb. */
function toHex(c: any): string | null {
	if (typeof c === 'number' && Number.isFinite(c)) return `#${(c >>> 0 & 0xffffff).toString(16).padStart(6, '0')}`
	if (typeof c === 'string' && /^#?[0-9a-f]{6}$/i.test(c.trim())) return `#${c.trim().replace('#', '').toLowerCase()}`
	if (c && typeof c === 'object') return toHex(c.hex ?? c.color ?? c.value)
	return null
}
const toInt = (hex: string) => parseInt(hex.replace('#', ''), 16)

/** Hue 0-360, saturation and brightness 0-100, to and from #rrggbb. */
function hsvToHex(hh: number, ss: number, vv: number): string {
	const s = ss / 100
	const v = vv / 100
	const c = v * s
	const x = c * (1 - Math.abs(((hh / 60) % 2) - 1))
	const m = v - c
	const [r, g, b] = hh < 60 ? [c, x, 0] : hh < 120 ? [x, c, 0] : hh < 180 ? [0, c, x] : hh < 240 ? [0, x, c] : hh < 300 ? [x, 0, c] : [c, 0, x]
	const to = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, '0')
	return `#${to(r)}${to(g)}${to(b)}`
}
function hexToHsv(hex: string): [number, number, number] {
	const n = toInt(hex)
	const r = ((n >> 16) & 255) / 255
	const g = ((n >> 8) & 255) / 255
	const b = (n & 255) / 255
	const max = Math.max(r, g, b)
	const d = max - Math.min(r, g, b)
	let hh = 0
	if (d) hh = max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4)
	if (hh < 0) hh += 360
	return [Math.round(hh), Math.round(max ? (d / max) * 100 : 0), Math.round(max * 100)]
}

/** White or black text, whichever reads better on the tag color. */
function textColorFor(hex: string): string {
	const n = parseInt(hex.replace('#', ''), 16)
	const r = (n >> 16) & 255
	const g = (n >> 8) & 255
	const b = n & 255
	return 0.299 * r + 0.587 * g + 0.114 * b > 170 ? '#000000' : '#ffffff'
}

// ── Staff tags (Owner, Admin, Manager, Mod from real server permissions) ──
const staffOn = () => (storage.cache as Data | undefined)?.staff === true
/** Staff tags take the person's role color (the color of their name) unless that's turned off. */
const roleColorOn = () => (storage.cache as Data | undefined)?.roleColor !== false
// Permission bit positions. Built at runtime (no 1n literals) so the plugin loads even where BigInt syntax isn't supported.
const BIT = { ADMINISTRATOR: 3, MANAGE_GUILD: 5, MANAGE_CHANNELS: 4, MANAGE_ROLES: 28, KICK_MEMBERS: 1, BAN_MEMBERS: 2, MANAGE_MESSAGES: 13, MODERATE_MEMBERS: 40 }
const STAFF: Record<string, Tag> = {
	owner: { text: 'Owner', color: '#f0b232' },
	admin: { text: 'Admin', color: '#ed4245' },
	manager: { text: 'Manager', color: '#f0883e' },
	mod: { text: 'Mod', color: '#5865f2' },
}
let discord: { guilds?: any; channels?: any; perms?: any; members?: any } | null = null
function discordBits() {
	if (discord) return discord
	const find = (...props: string[]) => {
		try {
			const [m] = lookupModule((withProps as any)(...props)) as any
			return m ?? null
		} catch {
			return null
		}
	}
	discord = {
		guilds: find('getGuild', 'getGuilds'),
		channels: find('getChannel', 'getDMFromUserId'),
		perms: find('canEveryoneRole'),
		members: find('getMember', 'getMemberIds'),
	}
	if (!discord.guilds || !discord.channels || !discord.perms) {
		const d = discord
		discord = null
		stats.staff = `waiting (${[!d.guilds && 'servers', !d.channels && 'channels', !d.perms && 'permissions'].filter(Boolean).join(', ')})`
		return d
	}
	stats.staff = 'ready'
	return discord
}
const has = (perms: any, bit: number) => {
	try {
		const B: any = (globalThis as any).BigInt
		if (B) {
			const mask = B(1) << B(bit)
			return (B(String(perms)) & mask) === mask
		}
		return bit < 31 && (Number(perms) & (1 << bit)) !== 0
	} catch {
		return false
	}
}
const staffCache = new Map<string, Tag | null>()
setInterval(() => staffCache.clear(), 60000)

/** The staff tag for someone in the server a message was sent in, from their real permissions. */
function staffTag(userId: string, channelId: string | undefined): Tag | null {
	if (!channelId) return null
	const d = discordBits()
	const channel = d.channels?.getChannel?.(channelId)
	const guildId = channel?.guild_id ?? channel?.guildId
	if (!guildId) return null
	const key = `${guildId}:${userId}`
	if (staffCache.has(key)) return staffCache.get(key) ?? null
	let tag: Tag | null = null
	try {
		const guild = d.guilds?.getGuild?.(guildId)
		if (guild && (guild.ownerId ?? guild.owner_id) === userId) tag = STAFF.owner
		else if (guild) {
			const compute = d.perms?.computePermissions ?? d.perms?.default?.computePermissions
			const perms = typeof compute === 'function' ? compute({ user: { id: userId }, context: guild }) : null
			if (perms != null) {
				if (has(perms, BIT.ADMINISTRATOR)) tag = STAFF.admin
				else if (has(perms, BIT.MANAGE_GUILD) || has(perms, BIT.MANAGE_ROLES) || has(perms, BIT.MANAGE_CHANNELS)) tag = STAFF.manager
				else if ([BIT.KICK_MEMBERS, BIT.BAN_MEMBERS, BIT.MODERATE_MEMBERS, BIT.MANAGE_MESSAGES].some(b => has(perms, b))) tag = STAFF.mod
			}
		}
	} catch (e: any) {
		stats.staff = `error: ${String(e?.message ?? e).slice(0, 60)}`
	}
	// Same color as their name: Discord's member info carries their top colored role's color.
	if (tag && roleColorOn()) {
		try {
			const member = d.members?.getMember?.(guildId, userId)
			const c = member?.colorString ?? (typeof member?.color === 'number' && member.color ? `#${member.color.toString(16).padStart(6, '0')}` : null)
			if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) tag = { ...tag, color: c.toLowerCase() }
		} catch {}
	}
	staffCache.set(key, tag)
	return tag
}

const stats = { staff: 'off', rows: 0, tagged: 0, menu: '', errors: [] as string[], chat: 'waiting' }
/** Runs one part of the plugin; if it fails, the rest still starts and the error shows in settings. */
function safely(label: string, fn: () => void) {
	try {
		fn()
	} catch (e: any) {
		stats.errors.push(`${label}: ${String(e?.message ?? e).slice(0, 120)}`)
	}
}
const cleanups: Array<() => unknown> = []

function toast(text: string) {
	try {
		;(ToastActionCreators as any).open('usertags-toast', { text })
	} catch {}
}

/**
 * Chat messages are drawn natively from rows Discord builds in JavaScript. Each message row can
 * carry a tag (that's how BOT and APP tags work), so the tag goes into the row of anyone tagged.
 */
const hookedProtos = new WeakSet<object>()
function hookRowManager(RowManager: any) {
	const proto = RowManager?.prototype
	if (!proto || typeof proto.generate !== 'function' || hookedProtos.has(proto)) return
	hookedProtos.add(proto)
	stats.chat = 'hooked'
	let input: any = null
	cleanups.push(
		before(proto, 'generate', (args: any) => {
			input = args?.[0]
			return args
		}),
	)
	cleanups.push(
		after(proto, 'generate', function (this: any, result: any) {
			try {
				const m = result?.message
				if (!m || typeof m !== 'object') return result
				stats.rows++
				const authorId = m.authorId ?? m.author?.id ?? input?.message?.author?.id
				// Your own tag comes first; otherwise a staff tag if that's turned on.
				let tag: Tag | null | undefined = authorId ? tags()[authorId] : undefined
				if (!tag && authorId && staffOn()) tag = staffTag(authorId, input?.message?.channel_id ?? m.channelId ?? m.channel_id)
				if (!tag) {
					// A removed tag: Discord can hand back the same message data, so take ours off it.
					if (m.__userTag) {
						delete m.tagText
						delete m.tagBackgroundColor
						delete m.tagTextColor
						delete m.__userTag
					}
					return result
				}
				// Keep Discord's own tags (BOT, APP, OP) where they are.
				if (m.tagText && !m.__userTag) return result
				const RN: any = ReactNative
				m.tagText = tag.text
				m.tagBackgroundColor = RN.processColor(tag.color)
				m.tagTextColor = RN.processColor(textColorFor(tag.color))
				m.__userTag = true
				stats.tagged++
			} catch {}
			return result
		}),
	)
}

/** Messages already on screen get their tag the next time Discord redraws them. */
function refreshChat(added: boolean) {
	toast(added ? 'Tag saved. Reopen the chat to see it on older messages.' : 'Tag removed. Reopen the chat to clear it from older messages.')
}

/** Hue, saturation and brightness on Discord's own sliders. */
function ColorSliders({ color, onChange }: { color: string; onChange: (hex: string) => void }) {
	const [hsv, setHsv] = React.useState<[number, number, number]>(() => hexToHsv(color))
	// Typing a hex code moves the sliders too.
	React.useEffect(() => {
		if (hsvToHex(...hsv) !== color) setHsv(hexToHsv(color))
	}, [color])
	const set = (i: number, v: number) => {
		const next = [...hsv] as [number, number, number]
		next[i] = Math.round(v)
		setHsv(next)
		onChange(hsvToHex(...next))
	}
	const row = (label: string, i: number, max: number) =>
		h(
			ReactNative.View,
			{ key: label },
			h(D.Text, { variant: 'text-xs/medium', color: 'text-muted' }, label),
			h(
				ReactNative.View,
				{ style: { height: 32, justifyContent: 'center' } },
				h(D.Slider, { value: hsv[i], minimumValue: 0, maximumValue: max, step: 1, onValueChange: (v: number) => set(i, v) }),
			),
		)
	return h(ReactNative.View, { style: { gap: 2 } }, row('Color', 0, 359), row('Strength', 1, 100), row('Brightness', 2, 100))
}

// ── Editing a tag ──────────────────────────────────────────────────────
/** What you're typing stays put while the color picker is open. */
const drafts: Record<string, { text: string; color: string }> = {}

function TagAlert({ userId, name }: { userId: string; name: string }) {
	const existing = tags()[userId]
	const draft = drafts[userId]
	const [text, setText] = React.useState(draft?.text ?? existing?.text ?? '')
	const [color, setColor] = React.useState(draft?.color ?? existing?.color ?? DEFAULT_COLOR)
	const [hexInput, setHexInput] = React.useState('')
	const close = () => {
		delete drafts[userId]
		AlertActionCreators.dismissAlert('usertags-edit')
	}
	const save = () => {
		const t = text.trim()
		if (!t) return
		saveTag(userId, { text: t.slice(0, 24), color, name })
		close()
	}
	return h(D.AlertModal, {
		title: existing ? `Edit ${name}’s tag` : `Tag ${name}`,
		content: 'Only you can see this tag.',
		extraContent: h(
			D.Stack,
			{ spacing: 12 },
			h(D.TextInput, {
				placeholder: 'Tag text, like Bestie',
				value: text,
				maxLength: 24,
				onChange: (t: string) => setText(t),
			}),
			// Preview of the tag in its color.
			h(
				ReactNative.View,
				{ style: { flexDirection: 'row', alignItems: 'center', gap: 10 } },
				h(
					ReactNative.View,
					{ style: { backgroundColor: color, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2 } },
					h(D.Text, { variant: 'text-xs/bold', style: { color: textColorFor(color) } }, (text.trim() || 'TAG').slice(0, 24)),
				),
				h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, color.toUpperCase()),
			),
			h(ColorSliders, { color, onChange: setColor }),
			h(D.TextInput, {
				placeholder: 'Or type a hex color, like #ff0033',
				value: hexInput,
				onChange: (t: string) => {
					setHexInput(t)
					const hx = toHex(t)
					if (hx) setColor(hx)
				},
			}),
		),
		actions: h(
			D.Stack,
			{ spacing: 8 },
			h(D.AlertActionButton, { text: 'Save tag', variant: 'primary', disabled: !text.trim(), onPress: save }),
			existing
				? h(D.AlertActionButton, {
						text: 'Remove tag',
						variant: 'destructive',
						onPress: () => {
							saveTag(userId, null)
							close()
						},
					})
				: null,
			h(D.AlertActionButton, { text: 'Cancel', variant: 'secondary', onPress: close }),
		),
	})
}

function editTag(userId: string, name: string) {
	try {
		;(ActionSheetActionCreators as any).hideActionSheet()
	} catch {}
	setTimeout(() => AlertActionCreators.openAlert('usertags-edit', h(TagAlert, { userId, name })), 250)
}

const displayName = (author: any) => author?.globalName ?? author?.global_name ?? author?.username ?? 'this person'

/** Puts "Tag this person" into the message long-press menu, using Discord's own row type. */
function addRow(tree: any, message: any): boolean {
	const author = message?.author
	const userId = author?.id
	if (!userId) return false
	const looksLikeRow = (el: any) => React.isValidElement(el) && typeof (el.props as any)?.label === 'string' && typeof (el.props as any)?.onPress === 'function'
	const visit = (el: any): boolean => {
		if (!React.isValidElement(el)) return false
		const props: any = el.props
		const kids = props?.children
		if (Array.isArray(kids) && kids.some(looksLikeRow)) {
			if (kids.some((k: any) => k?.key === 'jaxman-usertags')) return true
			const RowType = (kids.find(looksLikeRow) as any).type
			const has = tags()[userId]
			const name = displayName(author)
			kids.push(
				h(RowType, {
					key: 'jaxman-usertags',
					label: has ? 'Edit tag' : 'Tag this person',
					subLabel: has ? `${name}: ${has.text}` : `Give ${name} your own tag`,
					onPress: () => editTag(userId, name),
				}),
			)
			return true
		}
		if (Array.isArray(kids)) return kids.some(visit)
		return visit(kids)
	}
	return visit(tree)
}

// ── Settings: everyone you've tagged ───────────────────────────────────
function Settings() {
	const saved = storage.use() as Data | undefined
	const list = Object.entries(saved?.tags ?? {})
	const [newId, setNewId] = React.useState('')
	const [, tick] = React.useState(0)
	React.useEffect(() => {
		const t = setInterval(() => tick(x => x + 1), 1500)
		return () => clearInterval(t)
	}, [])
	const idOk = /^\d{15,21}$/.test(newId.trim())
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, paddingBottom: 48 } },
		h(
			D.Stack,
			{ spacing: 16 },
			h(D.Text, { variant: 'text-md/normal' }, 'Hold any message and tap “Tag this person”. Their tag shows next to their name in chat, and only you can see it.'),
			h(
				D.TableRowGroup,
				{ title: 'Staff tags' },
				h(D.TableSwitchRow, {
					label: 'Show staff tags',
					subLabel: 'Owner, Admin, Manager or Mod next to server staff, from their real permissions. Your own tags still come first.',
					value: saved?.staff === true,
					onValueChange: (v: boolean) => {
						;(storage as any).set({ ...((storage.cache as Data | undefined) ?? {}), staff: v }, true)
						staffCache.clear()
						toast(v ? 'Staff tags on. Reopen the chat to see them.' : 'Staff tags off. Reopen the chat to clear them.')
					},
				}),
				h(D.TableSwitchRow, {
					label: 'Use their role color',
					subLabel: 'The tag matches the color of their name. Off: Owner gold, Admin red, Manager orange, Mod blue.',
					value: saved?.roleColor !== false,
					disabled: saved?.staff !== true,
					onValueChange: (v: boolean) => {
						;(storage as any).set({ ...((storage.cache as Data | undefined) ?? {}), roleColor: v }, true)
						staffCache.clear()
						toast('Saved. Reopen the chat to see it.')
					},
				}),
			),
			h(
				D.TableRowGroup,
				{ title: list.length ? `Tagged (${list.length})` : 'Tagged' },
				...(list.length
					? list.map(([uid, t]) =>
							h(D.TableRow, {
								key: uid,
								label: t.text,
								subLabel: `${t.name ?? 'Unknown'} · ${uid}`,
								onPress: () => AlertActionCreators.openAlert('usertags-edit', h(TagAlert, { userId: uid, name: t.name ?? 'this person' })),
								trailing: h(D.Button, { text: 'Remove', size: 'sm', variant: 'destructive', onPress: () => saveTag(uid, null) }),
							}),
						)
					: [h(D.TableRow, { key: 'none', label: 'No one tagged yet' })]),
			),
			h(
				D.TableRowGroup,
				{ title: 'Tag by user ID' },
				h(
					ReactNative.View,
					{ style: { padding: 12, gap: 8 } },
					h(D.TextInput, { placeholder: 'User ID (turn on Developer Mode, then Copy User ID)', value: newId, onChange: (t: string) => setNewId(t) }),
					h(D.Button, {
						text: 'Add tag',
						variant: 'primary',
						disabled: !idOk,
						onPress: () => {
							const uid = newId.trim()
							setNewId('')
							AlertActionCreators.openAlert('usertags-edit', h(TagAlert, { userId: uid, name: tags()[uid]?.name ?? 'this person' }))
						},
					}),
				),
			),
			h(
				D.Text,
				{ variant: 'text-xs/normal', color: 'text-muted' },
				`Chat: ${stats.chat} · staff tags: ${saved?.staff ? stats.staff : 'off'} · rows seen: ${stats.rows} · tags shown: ${stats.tagged}${stats.menu ? ` · ${stats.menu}` : ''}${stats.errors.length ? ` · problems: ${stats.errors.join(' | ')}` : ''}`,
			),
		),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		safely('storage', () => {
			storage.get().catch(() => {})
		})
		// Discord's row builder is a class called RowManager, exported either directly or as default.
		// It's usually loaded already (chat is open at start), so look for it first, then wait for it.
		safely('chat lookup', () => {
			const [direct] = ((lookupModule(withName('RowManager')) as any) ?? []) as any
			if (direct) hookRowManager(direct)
			const [ns] = ((lookupModule(withDefaultExport(withName('RowManager'))) as any) ?? []) as any
			if (ns?.default) hookRowManager(ns.default)
		})
		safely('chat', () => {
			cleanups.push(waitForModules(withName('RowManager'), (exports: any) => safely('chat hook', () => hookRowManager(exports))) as unknown as () => unknown)
		})
		safely('chat (default)', () => {
			cleanups.push(
				waitForModules(withDefaultExport(withName('RowManager')), (exports: any) => safely('chat hook', () => hookRowManager(exports?.default))) as unknown as () => unknown,
			)
		})
		safely('menu', () => {
			cleanups.push(
				getModuleWithImportedPath(SHEET_PATH, (exports: any) =>
					safely('menu hook', () => {
						let current: any = null
						const patch = (target: any, key: string) =>
							cleanups.push(
								before(target, key, (args: any) => {
									current = args?.[0]?.message ?? null
									return args
								}),
								after(target, key, (result: any) => {
									if (current)
										safely('menu row', () => {
											stats.menu = addRow(result, current) ? 'menu ✓' : 'menu not found'
										})
									return result
								}),
							)
						const exp = exports?.default
						if (typeof exp === 'function') patch(exports, 'default')
						else if (exp && typeof exp.type === 'function') patch(exp, 'type')
					}),
				) as unknown as () => unknown,
			)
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
