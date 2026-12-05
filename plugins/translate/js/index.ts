/**
 * Translate: adds a Translate row to the message long-press menu. Tapping it sends only that
 * message's text to Google Translate and shows the result in a Discord pop-up. Nothing is sent
 * unless you tap. JavaScript and Discord components only, so it works on Android and iOS.
 */

import { ActionSheetActionCreators, AlertActionCreators, ToastActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { Clipboard } from '@valenced/externals/react-native-clipboard'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { after, before } from '@valenced/patcher'
import { React, ReactNative } from '@valenced/react'

const ID = 'jaxman.translate'
const SHEET_PATH = 'modules/messages/native/long_press/LongPressMessageActionSheet.tsx'
const h = React.createElement as any
const D: any = Design

const LANGS: Array<[string, string]> = [
	['auto', 'Phone language'], ['en', 'English'], ['es', 'Spanish'], ['pt', 'Portuguese'], ['fr', 'French'],
	['de', 'German'], ['it', 'Italian'], ['nl', 'Dutch'], ['pl', 'Polish'], ['tr', 'Turkish'], ['ru', 'Russian'],
	['uk', 'Ukrainian'], ['ar', 'Arabic'], ['hi', 'Hindi'], ['id', 'Indonesian'], ['vi', 'Vietnamese'],
	['th', 'Thai'], ['ja', 'Japanese'], ['ko', 'Korean'], ['zh-CN', 'Chinese (Simplified)'], ['zh-TW', 'Chinese (Traditional)'],
]
type Settings = { lang: string }
const storage = getJsonStorage<Settings>(pluginStoragePathFor(ID, 'settings.json'), { default: { lang: 'auto' } })

let status = 'Waiting for the message menu. Hold any message once.'
const cleanups: Array<() => unknown> = []

function phoneLang(): string {
	try {
		const RN: any = ReactNative
		const s = RN.NativeModules?.I18nManager?.localeIdentifier || RN.NativeModules?.SettingsManager?.settings?.AppleLocale ||
			RN.NativeModules?.SettingsManager?.settings?.AppleLanguages?.[0] || Intl.DateTimeFormat().resolvedOptions().locale || 'en'
		return String(s).replace('_', '-').split('-')[0] || 'en'
	} catch {
		return 'en'
	}
}
const targetLang = () => {
	const l = (storage.cache as Settings | undefined)?.lang ?? 'auto'
	return l === 'auto' ? phoneLang() : l
}
const langName = (code: string) => LANGS.find(([c]) => c === code)?.[1] ?? code

function toast(text: string) {
	try {
		;(ToastActionCreators as any).open('translate-toast', { text })
	} catch {}
}

async function translate(text: string, to: string): Promise<{ text: string; from: string }> {
	const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(to)}&dt=t&q=${encodeURIComponent(text)}`
	const res = await fetch(url)
	if (!res.ok) throw new Error(`Translate service said ${res.status}`)
	const data: any = await res.json()
	const out = (data?.[0] ?? []).map((part: any) => part?.[0] ?? '').join('')
	return { text: out, from: String(data?.[2] ?? '') }
}

function ResultAlert({ original }: { original: string }) {
	const [state, set] = React.useState<{ text?: string; from?: string; error?: string }>({})
	const to = targetLang()
	React.useEffect(() => {
		translate(original, to).then(r => set(r), e => set({ error: String(e?.message ?? e) }))
	}, [])
	const close = () => AlertActionCreators.dismissAlert('translate-result')
	const body = state.error
		? `Couldn’t translate: ${state.error}`
		: state.text === undefined
			? 'Translating…'
			: state.text
	return h(D.AlertModal, {
		title: state.from && state.text !== undefined ? `${langName(state.from)} → ${langName(to)}` : 'Translate',
		content: body,
		actions: h(
			D.Stack,
			{ spacing: 8 },
			state.text
				? h(D.AlertActionButton, {
						text: 'Copy translation',
						variant: 'primary',
						onPress: () => {
							Clipboard.setString(state.text!)
							toast('Translation copied')
							close()
						},
					})
				: null,
			h(D.AlertActionButton, { text: 'Close', variant: 'secondary', onPress: close }),
		),
	})
}

function showTranslation(message: any) {
	const text = String(message?.content ?? '').trim()
	if (!text) {
		toast('This message has no text to translate')
		return
	}
	try {
		;(ActionSheetActionCreators as any).hideActionSheet()
	} catch {}
	setTimeout(() => AlertActionCreators.openAlert('translate-result', h(ResultAlert, { original: text })), 250)
}

/** Finds the first list of menu rows in the long-press sheet and puts Translate at the top of it. */
function addRow(tree: any, message: any): boolean {
	const looksLikeRow = (el: any) => React.isValidElement(el) && typeof (el.props as any)?.label === 'string' && typeof (el.props as any)?.onPress === 'function'
	const visit = (el: any): boolean => {
		if (!React.isValidElement(el)) return false
		const props: any = el.props
		const kids = props?.children
		if (Array.isArray(kids) && kids.some(looksLikeRow)) {
			// The same children array can come back on the next render; don't add a second copy.
			if (kids.some((k: any) => k?.key === 'jaxman-translate')) return true
			const RowType = (kids.find(looksLikeRow) as any).type
			kids.unshift(
				h(RowType, {
					key: 'jaxman-translate',
					label: 'Translate',
					subLabel: `To ${langName(targetLang())}`,
					onPress: () => showTranslation(message),
				}),
			)
			return true
		}
		if (Array.isArray(kids)) return kids.some(visit)
		return visit(kids)
	}
	return visit(tree)
}

function Settings() {
	const saved = storage.use() as Settings | undefined
	const [, tick] = React.useState(0)
	React.useEffect(() => {
		const t = setInterval(() => tick(x => x + 1), 1000)
		return () => clearInterval(t)
	}, [])
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, paddingBottom: 48 } },
		h(
			D.Stack,
			{ spacing: 16 },
			h(D.Text, { variant: 'text-md/normal' }, 'Hold any message and tap Translate. Only that message’s text is sent to Google Translate, and only when you tap.'),
			h(
				D.TableRadioGroup,
				{ title: 'Translate into', value: saved?.lang ?? 'auto', onChange: (v: string) => storage.set({ lang: v }) },
				...LANGS.map(([code, name]) =>
					h(D.TableRadioRow, { key: code, label: code === 'auto' ? `${name} (${langName(phoneLang())})` : name, value: code }),
				),
			),
			h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, `Status: ${status}`),
		),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		storage.get().catch(() => {})
		cleanups.push(
			getModuleWithImportedPath(SHEET_PATH, (exports: any) => {
				let current: any = null
				const patch = (target: any, key: string) =>
					cleanups.push(
						before(target, key, (args: any) => {
							current = args?.[0]?.message ?? null
							return args
						}),
						after(target, key, (result: any) => {
							const message = current
							if (!message) return result
							status = addRow(result, message) ? 'Translate is in the message menu ✓' : 'Couldn’t find the menu rows. Send a screenshot of the menu to the developer.'
							return result
						}),
					)
				const exp = exports?.default
				if (typeof exp === 'function') patch(exports, 'default')
				else if (exp && typeof exp.type === 'function') patch(exp, 'type')
				else status = `Message menu looks different: ${Object.keys(exports ?? {}).join(', ')}`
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
