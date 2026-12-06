/**
 * Clean Links: strips tracking junk from links in messages you send (?si=, utm_, fbclid and so on).
 * The link still goes to the same place, it just stops telling sites who shared it.
 * JavaScript only, so it works on Android and iOS.
 */

import { Design } from '@valenced/discord/design'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { lookupModule, waitForModules } from '@valenced/modules/finders'
import { withProps } from '@valenced/modules/finders/filters'
import { before } from '@valenced/patcher'
import { React, ReactNative } from '@valenced/react'

const ID = 'jaxman.cleanlinks'
const h = React.createElement as any
const D: any = Design
type Data = { on: boolean; cleaned: number }
const storage = getJsonStorage<Data>(pluginStoragePathFor(ID, 'settings.json'), { default: { on: true, cleaned: 0 } })
const data = (): Data => ({ on: true, cleaned: 0, ...((storage.cache as Data | undefined) ?? {}) })

// Tracking parameters that never change where a link goes.
const ALWAYS = /^(utm_[a-z_]+|fbclid|gclid|gbraid|wbraid|dclid|msclkid|yclid|mc_eid|mc_cid|igshid|igsh|_hsenc|_hsmi|mkt_tok|wt_mc|spm|scm|ref_src|ref_url|trk|trkCampaign|sc_cid|oly_anon_id|oly_enc_id|vero_id|rb_clickid|s_cid)$/i
const PER_SITE: Array<[RegExp, RegExp]> = [
	[/(^|\.)(youtube\.com|youtu\.be|music\.youtube\.com)$/i, /^(si|feature|pp|ab_channel)$/i],
	[/(^|\.)(spotify\.com|spotify\.link)$/i, /^(si|context|nd|dlsi)$/i],
	[/(^|\.)(twitter\.com|x\.com|fxtwitter\.com|vxtwitter\.com)$/i, /^(s|t|ref_src|ref_url)$/i],
	[/(^|\.)tiktok\.com$/i, /^(_r|_t|is_from_webapp|sender_device|sender_web_id|share_app_id|share_link_id|share_item_id|social_sharing|source|tt_from|u_code|timestamp|user_id|utm_.+|web_id|refer|enter_from|enter_method|is_copy_url|checksum|sec_uid|lang|preview_pb)$/i],
	[/(^|\.)instagram\.com$/i, /^(igsh|igshid|img_index|utm_.+)$/i],
	[/(^|\.)reddit\.com$/i, /^(share_id|utm_.+|rdt|context)$/i],
	[/(^|\.)(amazon\.[a-z.]+|amzn\.to)$/i, /^(ref|ref_|pd_rd_.+|pf_rd_.+|content-id|psc|th|qid|sr|crid|sprefix|keywords|dib|dib_tag|linkCode|tag|linkId|camp|creative|creativeASIN)$/i],
]

let cleanedNow = 0
function cleanUrl(raw: string): string {
	try {
		const m = raw.match(/^(https?:\/\/)([^/?#\s]+)([^?#\s]*)(\?[^#\s]*)?(#\S*)?$/i)
		if (!m) return raw
		const [, scheme, host, path, query, hash] = m
		if (!query) return raw
		const site = PER_SITE.filter(([hostRe]) => hostRe.test(host)).map(([, p]) => p)
		const kept = query
			.slice(1)
			.split('&')
			.filter(Boolean)
			.filter(pair => {
				const key = decodeURIComponent(pair.split('=')[0] ?? '')
				return !(ALWAYS.test(key) || site.some(re => re.test(key)))
			})
		const out = `${scheme}${host}${path}${kept.length ? `?${kept.join('&')}` : ''}${hash ?? ''}`
		if (out !== raw) cleanedNow++
		return out
	} catch {
		return raw
	}
}

/** Cleans every link in a message, leaving code blocks alone. */
function cleanText(text: string): string {
	if (!text || !/https?:\/\//i.test(text)) return text
	return text
		.split(/(```[\s\S]*?```|`[^`]*`)/)
		.map((part, i) => (i % 2 ? part : part.replace(/https?:\/\/[^\s<>()]+[^\s<>().,!?;:'"]/gi, u => cleanUrl(u))))
		.join('')
}

const cleanups: Array<() => unknown> = []
let problem = ''

function hookSend(mod: any) {
	if (!mod || (mod as any).__cleanLinks) return
	;(mod as any).__cleanLinks = true
	const count = () => {
		if (cleanedNow) {
			const d = data()
			storage.set({ ...d, cleaned: d.cleaned + cleanedNow })
			cleanedNow = 0
		}
	}
	if (typeof mod.sendMessage === 'function')
		cleanups.push(
			before(mod, 'sendMessage', (args: any) => {
				try {
					const msg = args?.[1]
					if (data().on && msg && typeof msg.content === 'string') {
						msg.content = cleanText(msg.content)
						count()
					}
				} catch {}
				return args
			}),
		)
	if (typeof mod.editMessage === 'function')
		cleanups.push(
			before(mod, 'editMessage', (args: any) => {
				try {
					const msg = args?.[2]
					if (data().on && msg && typeof msg.content === 'string') {
						msg.content = cleanText(msg.content)
						count()
					}
				} catch {}
				return args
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
			{ title: 'Clean Links' },
			h(D.TableSwitchRow, {
				label: 'Clean links I send',
				subLabel: 'Removes tracking bits like ?si= and utm_ from YouTube, Spotify, TikTok, Instagram, X, Reddit, Amazon and more. The link still goes to the same place.',
				value: saved.on !== false,
				onValueChange: (v: boolean) => storage.set({ ...data(), on: v }),
			}),
		),
		h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, `Links cleaned so far: ${saved.cleaned ?? 0}${problem ? ` · ${problem}` : ''}`),
	)
}

/**
 * The message as it leaves your phone: Discord sends new and edited messages to
 * /channels/<id>/messages. Cleaning the content there works whichever button or menu sent it.
 */
function hookRequests() {
	const XHR: any = (globalThis as any).XMLHttpRequest
	if (!XHR?.prototype?.open || !XHR?.prototype?.send) return
	const open = XHR.prototype.open
	const send = XHR.prototype.send
	XHR.prototype.open = function (this: any, method: string, url: any, ...rest: any[]) {
		try {
			this.__clMessage = /^(POST|PATCH)$/i.test(method) && typeof url === 'string' && /\/channels\/\d+\/messages(\/\d+)?(\?|$)/.test(url)
		} catch {}
		return open.call(this, method, url, ...rest)
	}
	XHR.prototype.send = function (this: any, body: any) {
		try {
			if (this.__clMessage && data().on && typeof body === 'string' && body.includes('"content"')) {
				const json = JSON.parse(body)
				if (json && typeof json.content === 'string') {
					const cleaned = cleanText(json.content)
					if (cleaned !== json.content) {
						json.content = cleaned
						body = JSON.stringify(json)
						const d = data()
						storage.set({ ...d, cleaned: d.cleaned + 1 })
					}
				}
			}
		} catch {}
		return send.call(this, body)
	}
	cleanups.push(() => {
		XHR.prototype.open = open
		XHR.prototype.send = send
	})
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		storage.get().catch(() => {})
		hookRequests()
		try {
			const [m] = ((lookupModule(withProps('sendMessage', 'editMessage') as any) as any) ?? []) as any
			if (m) hookSend(m)
			else cleanups.push(waitForModules(withProps('sendMessage', 'editMessage') as any, (e: any) => hookSend(e)) as unknown as () => unknown)
		} catch (e: any) {
			problem = `Couldn’t find Discord’s send button code (${String(e?.message ?? e).slice(0, 60)})`
		}
	},
	stop() {
		for (const c of cleanups.splice(0)) {
			try {
				c()
			} catch {}
		}
	},
})
