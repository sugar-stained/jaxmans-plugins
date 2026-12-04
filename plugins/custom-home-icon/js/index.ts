/**
 * Custom Home Icon: replaces the Discord logo on the home button (top of the server list, opens your
 * DMs) with any image you choose. JavaScript only, so it works on Android and iOS.
 *
 * The home button is Discord's `GuildsBarMessages` component. We patch its render output, find the
 * logo icon inside it, and swap that for an image that fills the button.
 */

import { Design } from '@valenced/discord/design'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { Clipboard } from '@valenced/externals/react-native-clipboard'
import { existsSync, readFileSync, writeFileSync } from '@valenced/modules/native/fs'
import { after } from '@valenced/patcher'
import { React, ReactNative } from '@valenced/react'

const ID = 'jaxman.customhomeicon'
const HOME_BUTTON_PATH = 'modules/guilds_bar/native/GuildsBarMessages.tsx'
const h = React.createElement as any
const D: any = Design

type Settings = { url: string; shape: 'circle' | 'rounded' }
const storage = getJsonStorage<Settings>(pluginStoragePathFor(ID, 'settings.json'), {
	default: { url: '', shape: 'circle' },
})

/** What happened on the last render, shown on the settings page. */
let lastResult = 'The home button hasn’t been drawn yet. Open the server list.'
const cleanups: Array<() => unknown> = []
/** Set when a photo picker closed Discord last time, shown once on the settings page. */
let crashedPicker: string | null = null

function typeName(t: any): string {
	if (!t) return ''
	if (typeof t === 'string') return t
	return t.displayName || t.name || t.type?.displayName || t.type?.name || t.render?.name || ''
}

/** A short text map of the button's layout (names, colours, sizes) to send to the developer. */
function describe(el: any, depth = 8): string {
	if (!React.isValidElement(el)) return Array.isArray(el) ? `[${el.map(e => describe(e, depth)).join(', ')}]` : typeof el
	const props: any = el.props ?? {}
	const st = flatStyle(props.style)
	const info = ['backgroundColor', 'borderColor', 'borderWidth', 'width', 'height', 'padding', 'margin', 'borderRadius', 'overflow']
		.filter(k => st[k] !== undefined && typeof st[k] !== 'object')
		.map(k => `${k}=${st[k]}`)
	const extra = Object.keys(props).filter(k => /color|selected|background|highlight/i.test(k)).map(k => `${k}=${typeof props[k] === 'object' ? '{}' : props[k]}`)
	const kids = React.Children.toArray(props.children)
	const inner = depth > 0 && kids.length ? `(${kids.map(k => describe(k, depth - 1)).join(', ')})` : ''
	return `<${typeName((el as any).type) || '?'}${[...info, ...extra].length ? ' ' + [...info, ...extra].join(' ') : ''}>${inner}`
}
/** The layout from the last time the home button was drawn. */
let lastLayout = ''

/** The Discord logo: a Clyde/Discord-named icon, or else the first icon component. */
function isLogo(el: any): boolean {
	const n = typeName(el?.type)
	return /clyde|discord|logo/i.test(n) && /icon|logo/i.test(n)
}
function isAnyIcon(el: any): boolean {
	return /Icon$/.test(typeName(el?.type))
}

function imageFor(s: Settings) {
	return h(ReactNative.Image, {
		source: { uri: s.url },
		resizeMode: 'cover',
		style: {
			position: 'absolute',
			// A little bigger than its box so it covers Discord's highlight ring around the logo.
			top: -3,
			left: -3,
			right: -3,
			bottom: -3,
			borderRadius: s.shape === 'circle' ? 999 : 17,
		},
	})
}

const CLEAR = { backgroundColor: 'transparent', borderColor: 'transparent' }

function flatStyle(style: any): any {
	if (!style) return {}
	if (Array.isArray(style)) return Object.assign({}, ...style.map(flatStyle))
	return typeof style === 'object' ? style : {}
}

/** A plain coloured box with nothing inside: the button's background or highlight layer. */
function isBackgroundLayer(el: any): boolean {
	if (!React.isValidElement(el)) return false
	const props: any = el.props
	if (props?.children !== undefined && props?.children !== null) return false
	const st = flatStyle(props?.style)
	return st.backgroundColor !== undefined || st.borderColor !== undefined
}

function cleared(el: any): any {
	const props: any = el.props
	return props?.style !== undefined ? React.cloneElement(el, { style: [props.style, CLEAR] }) : el
}

/**
 * Walks the rendered tree and swaps the first element that matches `test`. On the way back up, the
 * few boxes just around the icon lose their background and border colour, and plain background
 * layers next to it are cleared, so Discord's blue highlight doesn't show around your image.
 */
function swap(el: any, test: (e: any) => boolean, replacement: any, depth = 0): [any, number] {
	if (!React.isValidElement(el)) return [el, -1]
	if (test(el)) return [replacement, 0]
	const children = (el.props as any)?.children
	if (children === undefined) return [el, -1]
	let found = -1
	const mapped = React.Children.map(children, (c: any) => {
		if (found >= 0) return c
		const [n, up] = swap(c, test, replacement, depth + 1)
		if (up >= 0) found = up + 1
		return n
	})
	if (found < 0) return [el, -1]
	const kids = (Array.isArray(mapped) ? mapped : [mapped]).map((c: any) =>
		found <= 2 && isBackgroundLayer(c) ? cleared(c) : c,
	)
	const self = React.cloneElement(el as any, {}, ...kids)
	return [found <= 3 ? cleared(self) : self, found]
}

function patchHomeButton(result: any) {
	const s = storage.cache as Settings | undefined
	if (!s?.url) {
		lastResult = 'No image set yet.'
		return result
	}
	const img = imageFor(s)
	let [out, lvl] = swap(result, isLogo, img)
	if (lvl < 0) [out, lvl] = swap(result, isAnyIcon, img)
	const ok = lvl >= 0
	lastLayout = describe(result)
	lastResult = ok
		? 'Home icon replaced ✓'
		: `Couldn’t find the logo inside the home button. Copy this and send it to the developer:\n${describe(result)}`
	return ok ? out : result
}

/**
 * Photo pickers this Discord build might ship, safest first. Before opening one we write down which one,
 * and clear it once it returns. If Discord closes while a picker is open, the next launch sees the note
 * and skips that picker from then on.
 */
const CRUMB = pluginStoragePathFor(ID, 'picker.json')
type Crumb = { trying: string | null; broken: string[] }
function readCrumb(): Crumb {
	try {
		if (existsSync(CRUMB)) return { trying: null, broken: [], ...JSON.parse(readFileSync(CRUMB)) }
	} catch {}
	return { trying: null, broken: [] }
}
function writeCrumb(c: Crumb) {
	try {
		writeFileSync(CRUMB, JSON.stringify(c))
	} catch {}
}
/** Run once at start: a picker still marked "trying" means it closed Discord last time. */
function settleCrumb(): string | null {
	const c = readCrumb()
	if (!c.trying) return null
	const crashed = c.trying
	writeCrumb({ trying: null, broken: [...new Set([...c.broken, crashed])] })
	return crashed
}

function nativeModule(name: string): any {
	const RN: any = ReactNative
	try {
		const t = RN.TurboModuleRegistry?.get?.(name)
		if (t) return t
	} catch {}
	return RN.NativeModules?.[name]
}

const PICKERS: Array<{ name: string; available: () => boolean; pick: () => Promise<string | null> }> = [
	{
		name: 'document',
		available: () => !!(nativeModule('RNDocumentPicker') ?? nativeModule('NativeDocumentPicker'))?.pick,
		async pick() {
			const dp = nativeModule('RNDocumentPicker') ?? nativeModule('NativeDocumentPicker')
			try {
				const r: any = await dp.pick({
					type: ['image/*'],
					allowMultiSelection: false,
					allowVirtualFiles: false,
					mode: 'import',
					requestLongTermAccess: false,
				})
				const f = Array.isArray(r) ? r[0] : r
				return f?.fileCopyUri || f?.uri || null
			} catch (e: any) {
				if (/cancel/i.test(String(e?.code ?? e?.message))) return null
				throw e
			}
		},
	},
	{
		name: 'image-picker',
		available: () => !!nativeModule('ImagePickerManager')?.launchImageLibrary,
		async pick() {
			const r: any = await new Promise(res =>
				nativeModule('ImagePickerManager').launchImageLibrary(
					{ mediaType: 'photo', selectionLimit: 1, includeBase64: false, includeExtra: false },
					res,
				),
			)
			if (r?.didCancel) return null
			if (r?.errorCode) throw new Error(r.errorMessage || r.errorCode)
			return r?.assets?.[0]?.uri ?? null
		},
	},
	{
		name: 'expo',
		available: () => !!(globalThis as any).expo?.modules?.ExponentImagePicker?.launchImageLibraryAsync,
		async pick() {
			const r: any = await (globalThis as any).expo.modules.ExponentImagePicker.launchImageLibraryAsync({
				mediaTypes: 'Images',
				allowsEditing: false,
				quality: 1,
			})
			if (r?.canceled || r?.cancelled) return null
			return r?.assets?.[0]?.uri ?? r?.uri ?? null
		},
	},
]

/** Opens the phone's photo picker with the first picker that exists and hasn't crashed before. */
async function pickImage(): Promise<string | null> {
	const { broken } = readCrumb()
	const picker = PICKERS.find(p => !broken.includes(p.name) && p.available())
	if (!picker) {
		const RN: any = ReactNative
		const found = Object.keys(RN.NativeModules ?? {}).filter(k => /pick|photo|image|media|document/i.test(k))
		throw new Error(
			`No working photo picker found. Tried: ${PICKERS.map(p => `${p.name}${broken.includes(p.name) ? ' (crashed)' : p.available() ? '' : ' (missing)'}`).join(', ')}. Modules: ${found.join(', ') || 'none'}`,
		)
	}
	writeCrumb({ trying: picker.name, broken })
	try {
		return await picker.pick()
	} finally {
		writeCrumb({ trying: null, broken })
	}
}

/** Reads a local file into a data: URI so it keeps working after the picker's temp copy is gone. */
async function toDataUri(uri: string): Promise<string> {
	const blob = await (await fetch(uri)).blob()
	if (blob.size > 8 * 1024 * 1024) throw new Error('That image is over 8 MB. Pick a smaller one.')
	return await new Promise((res, rej) => {
		const r = new FileReader()
		r.onload = () => res(String(r.result))
		r.onerror = () => rej(new Error('Couldn\u2019t read the image.'))
		r.readAsDataURL(blob)
	})
}

function Settings() {
	const saved = storage.use() as Settings | undefined
	const uploaded = !!saved?.url?.startsWith('data:')
	const [url, setUrl] = React.useState(uploaded ? '' : (saved?.url ?? ''))
	const [busy, setBusy] = React.useState(false)
	const [pickError, setPickError] = React.useState(
		crashedPicker ? `That picker closed Discord last time, so it\u2019s turned off. Tap upload again to try another one.` : '',
	)
	const upload = async () => {
		setBusy(true)
		setPickError('')
		try {
			const uri = await pickImage()
			if (uri) {
				storage.set({ url: await toDataUri(uri) })
				setUrl('')
			}
		} catch (e: any) {
			setPickError(String(e?.message ?? e))
		} finally {
			setBusy(false)
		}
	}
	const [, tick] = React.useState(0)
	React.useEffect(() => {
		const t = setInterval(() => tick(x => x + 1), 1000)
		return () => clearInterval(t)
	}, [])
	const shape = saved?.shape ?? 'circle'
	const looksLikeImage = /^https?:\/\/\S+/i.test(url.trim())
	const previewUri = looksLikeImage ? url.trim() : uploaded ? saved!.url : ''
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, paddingBottom: 48 } },
		h(
			D.Stack,
			{ spacing: 16 },
			h(D.Button, {
				text: busy ? 'Opening\u2026' : 'Upload from your phone',
				variant: 'primary',
				disabled: busy,
				onPress: upload,
			}),
			pickError ? h(D.Text, { variant: 'text-sm/normal', color: 'text-danger' }, pickError) : null,
			h(D.TextInput, {
				label: uploaded ? 'Or use a link instead' : 'Or paste an image link',
				placeholder: 'https://…/your-image.gif',
				value: url,
				onChange: setUrl,
				autoCapitalize: 'none',
				autoCorrect: false,
				description: 'Paste a direct link to a PNG, JPG or GIF. Animated GIFs work. Tip: in Discord, open an image, tap Copy Link.',
			}),
			previewUri
				? h(
						D.Card,
						null,
						h(
							ReactNative.View,
							{ style: { alignItems: 'center' } },
							h(D.Text, { variant: 'text-sm/medium', color: 'text-muted', style: { marginBottom: 8 } }, uploaded && !looksLikeImage ? 'Your uploaded image' : 'Preview'),
							h(
								ReactNative.View,
								{ style: { width: 56, height: 56 } },
								imageFor({ url: previewUri, shape }),
							),
						),
					)
				: null,
			h(
				D.TableRadioGroup,
				{
					title: 'Shape',
					value: shape,
					onChange: (v: Settings['shape']) => storage.set({ shape: v }),
				},
				h(D.TableRadioRow, { label: 'Circle', value: 'circle' }),
				h(D.TableRadioRow, { label: 'Rounded square', value: 'rounded' }),
			),
			h(D.Button, {
				text: 'Save link',
				variant: 'secondary',
				disabled: !looksLikeImage,
				onPress: () => storage.set({ url: url.trim() }),
			}),
			h(D.Button, {
				text: 'Use the normal Discord logo',
				variant: 'secondary',
				onPress: () => {
					setUrl('')
					storage.set({ url: '' })
				},
			}),
			h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, `Status: ${lastResult}`),
			lastLayout
				? h(D.Button, {
						text: 'Copy button layout (for bug reports)',
						variant: 'tertiary',
						size: 'sm',
						onPress: () => Clipboard.setString(lastLayout),
					})
				: null,
		),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		crashedPicker = settleCrumb()
		storage.get().catch(() => {})
		cleanups.push(
			getModuleWithImportedPath(HOME_BUTTON_PATH, (exports: any) => {
				const exp = exports?.default
				if (typeof exp === 'function') cleanups.push(after(exports, 'default', patchHomeButton))
				else if (exp && typeof exp.type === 'function') cleanups.push(after(exp, 'type', patchHomeButton))
				else lastResult = `Home button module looks different than expected: ${Object.keys(exports ?? {}).join(', ')}`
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
