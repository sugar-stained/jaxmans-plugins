/**
 * Smooth Stickers: the sticker picker lags because every animated sticker on screen plays at once.
 * This keeps animated stickers still inside the picker only, using Discord's own sticker component
 * with its animation turned off. Hold a sticker (Discord's own preview) to see it move, and stickers
 * in chat still animate as normal. Works the same on Android and iOS.
 */

import { Design } from '@valenced/discord/design'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { before } from '@valenced/patcher'
import { React } from '@valenced/react'

const ID = 'jaxman.smoothstickers'
const h = React.createElement as any
const D: any = Design

type Data = { pause: boolean }
const storage = getJsonStorage<Data>(pluginStoragePathFor(ID, 'settings.json'), { default: { pause: true } })
const pauseOn = () => ((storage.cache as Data | undefined)?.pause ?? true) !== false

/** True for anything drawn inside a sticker picker row. */
const InPicker = React.createContext(false)

// Discord's sticker component reads different names in different versions, so all of them are set.
const STILL = { animate: false, shouldAnimate: false, disableAnimation: true, disableAnimations: true, autoplay: false, autoPlay: false }

const seen = { rows: 0, stickers: 0, lottie: 0, props: '' }
const cleanups: Array<() => unknown> = []

/** The function to patch for a component export, whether plain or wrapped in React.memo. */
function target(exports: any): [any, string] | null {
	const d = exports?.default
	if (typeof d === 'function') return [exports, 'default']
	if (d && typeof d.type === 'function') return [d, 'type']
	if (d && typeof d.render === 'function') return [d, 'render']
	return null
}

function hookRow(exports: any) {
	const t = target(exports)
	if (!t) return
	// Everything the row draws is marked as "in the picker".
	const orig = t[0][t[1]]
	const wrapped = function (this: any, ...a: any[]) {
		seen.rows++
		const out = orig.apply(this, a)
		return pauseOn() ? h(InPicker.Provider, { value: true }, out) : out
	}
	Object.assign(wrapped, orig)
	t[0][t[1]] = wrapped
	cleanups.push(() => {
		if (t[0][t[1]] === wrapped) t[0][t[1]] = orig
	})
}

/** Discord's sticker: when it's in the picker, ask it to stay still. */
function hookSticker(exports: any) {
	const t = target(exports)
	if (!t) return
	cleanups.push(
		before(t[0], t[1], (args: any) => {
			// Always called, so the hook order never changes between renders.
			const inPicker = React.useContext(InPicker)
			const p = args?.[0]
			if (!seen.props && p && typeof p === 'object') seen.props = Object.keys(p).join(', ')
			if (!inPicker || !p || typeof p !== 'object') return args
			seen.stickers++
			return [{ ...p, ...STILL }, ...args.slice(1)]
		}),
	)
}

/** Lottie (the moving vector stickers): kept on their first frame in the picker. */
function hookLottie(exports: any) {
	const t = target(exports)
	if (!t) return
	cleanups.push(
		before(t[0], t[1], (args: any) => {
			const inPicker = React.useContext(InPicker)
			const p = args?.[0]
			if (!inPicker || !p || typeof p !== 'object') return args
			seen.lottie++
			return [{ ...p, autoPlay: false, autoplay: false, loop: false, speed: 0, progress: 0 }, ...args.slice(1)]
		}),
	)
}

function Settings() {
	const saved = storage.use() as Data | undefined
	const [, tick] = React.useState(0)
	React.useEffect(() => {
		const t = setInterval(() => tick(x => x + 1), 1000)
		return () => clearInterval(t)
	}, [])
	const on = (saved?.pause ?? true) !== false
	return h(
		D.Stack,
		{ spacing: 16, style: { padding: 16 } },
		h(
			D.TableRowGroup,
			{ title: 'Sticker picker' },
			h(D.TableSwitchRow, {
				label: 'Keep animated stickers still',
				subLabel: 'Stops the lag when you scroll. Hold a sticker to see it move. Stickers in chat still animate.',
				value: on,
				onValueChange: (v: boolean) => storage.set({ pause: v }),
			}),
		),
		h(
			D.Text,
			{ variant: 'text-xs/normal', color: 'text-muted' },
			seen.rows
				? `Working: ${seen.stickers + seen.lottie} stickers kept still so far.${seen.props ? ` (sticker info: ${seen.props})` : ''}`
				: 'Open the sticker picker once, then come back here to check it’s working.',
		),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		cleanups.push(getModuleWithImportedPath('modules/stickers/native/StickerPickerListRow.tsx', hookRow) as unknown as () => unknown)
		cleanups.push(getModuleWithImportedPath('modules/stickers/native/Sticker.tsx', hookSticker) as unknown as () => unknown)
		cleanups.push(getModuleWithImportedPath('modules/stickers/native/NativeLottieView.tsx', hookLottie) as unknown as () => unknown)
	},
	stop() {
		for (const c of cleanups.splice(0)) {
			try {
				c()
			} catch {}
		}
	},
})
