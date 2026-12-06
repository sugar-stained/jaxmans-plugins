/**
 * Link Check: before Discord opens a link, it's checked for common scam signs (fake Nitro or
 * Steam gifts, lookalike names like dlscord or steamcommunlty, disguised addresses). If one
 * shows up, a Discord alert explains why and you choose to open it or not.
 * JavaScript only, so it works on Android and iOS.
 */

import { AlertActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { instead } from '@valenced/patcher'
import { React, ReactNative } from '@valenced/react'

const ID = 'jaxman.linkcheck'
const h = React.createElement as any
const D: any = Design
type Data = { on: boolean; warned: number }
const storage = getJsonStorage<Data>(pluginStoragePathFor(ID, 'settings.json'), { default: { on: true, warned: 0 } })
const data = (): Data => ({ on: true, warned: 0, ...((storage.cache as Data | undefined) ?? {}) })

// Real sites for brands scammers copy. A lookalike of one of these is the biggest red flag.
const BRANDS: Record<string, string[]> = {
	discord: ['discord.com', 'discord.gg', 'discordapp.com', 'discordapp.net', 'discord.media', 'discord.new', 'discord.gift', 'discordstatus.com', 'discord.dev', 'discord.co', 'dis.gd', 'discordmerch.com'],
	steamcommunity: ['steamcommunity.com'],
	steampowered: ['steampowered.com'],
	roblox: ['roblox.com', 'rbxcdn.com', 'rblx.co'],
	paypal: ['paypal.com', 'paypal.me'],
	epicgames: ['epicgames.com', 'unrealengine.com', 'fortnite.com'],
}
// Well-known safe sites that happen to use those names.
const SAFE = [
	'steamstatic.com', 'steamusercontent.com', 'steam.tv', 'steamdeck.com', 's.team', 'steamdb.info', 'steamgifts.com', 'steamladder.com', 'steamid.io', 'steamrep.com',
	'discord.me', 'discordbotlist.com', 'discordservers.com', 'discords.com', 'discordlist.gg', 'discord.js.org', 'discordjs.dev', 'discordpy.readthedocs.io', 'discordlookup.com', 'top.gg', 'disboard.org',
	'robloxdev.com', 'roblox.qq.com', 'rolimons.com', 'rbxcdn.com',
]
const ALL_REAL = [...Object.values(BRANDS).flat(), ...SAFE]

const isReal = (host: string) => ALL_REAL.some(d => host === d || host.endsWith(`.${d}`))
/** Undoes common letter swaps (0→o, 1→l, rn→m) so "dlscord" and "disc0rd" both read as discord. */
const unSwap = (s: string) =>
	s
		.toLowerCase()
		.replace(/rn/g, 'm')
		.replace(/vv/g, 'w')
		.replace(/[0]/g, 'o')
		.replace(/[1|!]/g, 'l')
		.replace(/3/g, 'e')
		.replace(/[4@]/g, 'a')
		.replace(/5/g, 's')
		.replace(/7/g, 't')
		.replace(/[^a-z]/g, '')
		.replace(/l/g, 'i')
/** True if two words differ by at most one letter (swapped, added or missing). */
function nearly(a: string, b: string): boolean {
	if (a === b) return true
	if (Math.abs(a.length - b.length) > 1) return false
	let i = 0
	let j = 0
	let edits = 0
	while (i < a.length && j < b.length) {
		if (a[i] === b[j]) {
			i++
			j++
			continue
		}
		if (++edits > 1) return false
		if (a.length > b.length) i++
		else if (b.length > a.length) j++
		else {
			i++
			j++
		}
	}
	return edits + (a.length - i) + (b.length - j) <= 1
}

/** Reasons a link looks like a scam, or nothing if it looks fine. */
export function checkLink(url: string): string[] {
	const reasons: string[] = []
	const m = String(url).match(/^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)?(\?[^#]*)?/i)
	if (!m) return reasons
	const scheme = m[1].toLowerCase()
	if (scheme !== 'http' && scheme !== 'https') return reasons
	let authority = m[2]
	if (authority.includes('@')) {
		reasons.push('The address hides its real site behind an “@”, a trick to make it look like a different site.')
		authority = authority.split('@').pop() ?? authority
	}
	const host = authority.replace(/:\d+$/, '').toLowerCase().replace(/\.$/, '')
	if (isReal(host)) return reasons
	const rest = `${m[3] ?? ''}${m[4] ?? ''}`.toLowerCase()
	if (/(^|\.)xn--/.test(host)) reasons.push('The site name uses look-alike letters from other alphabets.')
	if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) reasons.push('It goes to a bare number address instead of a site name.')
	const labels = host.split('.')
	const name = unSwap(labels.slice(0, -1).join(''))
	for (const brand of Object.keys(BRANDS)) {
		const b = unSwap(brand)
		const words = labels.slice(0, -1).map(unSwap)
		if (name.includes(b) || words.some(w => nearly(w, b))) {
			const nice: Record<string, string> = { discord: 'Discord', steamcommunity: 'Steam', steampowered: 'Steam', roblox: 'Roblox', paypal: 'PayPal', epicgames: 'Epic Games' }
			reasons.push(`It looks like ${nice[brand] ?? brand}, but it isn’t their real site (${host}).`)
			break
		}
	}
	if (/(free|claim|gift)[-_.]*(nitro|steam|robux|skins?)|(nitro|steam|robux)[-_.]*(gift|free|drop)/.test(host + rest)) reasons.push('It promises free Nitro, Steam or Robux, which is how most Discord scams start.')
	return reasons
}

function WarnAlert({ url, reasons, open }: { url: string; reasons: string[]; open: () => void }) {
	const close = () => AlertActionCreators.dismissAlert('linkcheck-warn')
	return h(D.AlertModal, {
		title: 'This link might be a scam',
		content: `${reasons.join('\n\n')}\n\n${url.length > 120 ? `${url.slice(0, 120)}…` : url}`,
		actions: h(
			D.Stack,
			{ spacing: 8 },
			h(D.AlertActionButton, { text: 'Don’t open', variant: 'primary', onPress: close }),
			h(D.AlertActionButton, {
				text: 'Open anyway',
				variant: 'destructive',
				onPress: () => {
					close()
					setTimeout(open, 200)
				},
			}),
		),
	})
}

const cleanups: Array<() => unknown> = []
let hooked = 0

/** Discord's link openers: each is checked before it opens anything. */
function hookOpener(exports: any) {
	const key = typeof exports?.default === 'function' ? 'default' : typeof exports?.handleURL === 'function' ? 'handleURL' : null
	if (!key) return
	hooked++
	cleanups.push(
		instead(exports, key, function (this: any, args: any[], orig: any) {
			try {
				const a0 = args?.[0]
				const url = typeof a0 === 'string' ? a0 : (a0?.url ?? a0?.href ?? '')
				if (data().on && typeof url === 'string' && url) {
					const reasons = checkLink(url)
					if (reasons.length) {
						const d = data()
						storage.set({ ...d, warned: d.warned + 1 })
						AlertActionCreators.openAlert('linkcheck-warn', h(WarnAlert, { url, reasons, open: () => orig.apply(this, args) }))
						return undefined
					}
				}
			} catch {}
			return orig.apply(this, args)
		}),
	)
}

function Settings() {
	const saved = (storage.use() as Data | undefined) ?? data()
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, gap: 16 } },
		h(
			D.TableRowGroup,
			{ title: 'Link Check' },
			h(D.TableSwitchRow, {
				label: 'Check links before opening',
				subLabel: 'Warns about fake Nitro or Steam gifts, lookalike sites (like dlscord or steamcommunlty) and disguised addresses. You can still open them.',
				value: saved.on !== false,
				onValueChange: (v: boolean) => storage.set({ ...data(), on: v }),
			}),
		),
		h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, `Sketchy links caught so far: ${saved.warned ?? 0}`),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		storage.get().catch(() => {})
		for (const path of ['modules/links/native/handleURL.tsx', 'modules/links/native/BrowserManager.tsx'])
			cleanups.push(getModuleWithImportedPath(path, (e: any) => hookOpener(e)) as unknown as () => unknown)
	},
	stop() {
		for (const c of cleanups.splice(0)) {
			try {
				c()
			} catch {}
		}
	},
})
