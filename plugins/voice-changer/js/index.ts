/**
 * Voice Changer, JS side. Every screen is built from Discord's own components (Design), and the
 * voice button lives inside Discord's real call controls bar.
 *
 * The native side (Kotlin + C) owns the voice engine and settings; these sheets read its state and
 * call it through the Valenced bridge.
 */

import { ActionSheetActionCreators, AlertActionCreators, ToastActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { BottomSheet } from '@valenced/externals/gorhom'
import { Clipboard } from '@valenced/externals/react-native-clipboard'
import { callNativeMethod, callNativeMethodSync } from '@valenced/modules/native'
import { after, instead } from '@valenced/patcher'
import { React, ReactNative } from '@valenced/react'

const ID = 'jaxman.voicechanger'
const h = React.createElement as any
const D: any = Design

// ------------------------------------------------------------------ bridge

type Music = { state: string; title: string; positionMs: number; durationMs: number; volume: number; error: string }
type VcState = {
	preset: number
	title: string
	extras: string
	pitchTweak: number
	formantTweak: number
	distortion: number
	volume: number
	robot: boolean
	baseRobot: boolean
	fx: number[]
	fxNames: string[]
	bass: number
	treble: number
	monitor: boolean
	voices: string[]
	main: number[]
	more: number[]
	presets: { name: string; active: boolean }[]
	music: Music
}

const call = (name: string, args: any[] = []): any => {
	try {
		return callNativeMethodSync(`${ID}.${name}` as any, args as any)
	} catch (e) {
		console.log(`[VoiceChanger] ${name} failed: ${e}`)
		return ''
	}
}

function readState(): VcState | null {
	try {
		return JSON.parse(call('state'))
	} catch {
		return null
	}
}

/** Live state for a sheet: re-reads after every action and twice a second (for music progress). */
function useVc(): [VcState | null, () => void] {
	const [s, set] = React.useState(readState)
	const refresh = React.useCallback(() => set(readState()), [])
	React.useEffect(() => {
		const t = setInterval(refresh, 500)
		return () => clearInterval(t)
	}, [refresh])
	return [s, refresh]
}

function toast(text: string) {
	try {
		;(ToastActionCreators as any).open('voice-changer-toast', { text })
	} catch {}
}

const open = (component: any, key: string) =>
	(ActionSheetActionCreators as any).openLazy(Promise.resolve({ default: component }), key, {}, 'stack')

// ------------------------------------------------------------------ shared bits

function SliderCard(props: {
	label: string
	valueText: string
	value: number
	min: number
	max: number
	step: number
	hint?: string
	onChange: (v: number) => void
}) {
	return h(
		D.Card,
		null,
		h(
			ReactNative.View,
			{ style: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' } },
			h(D.Text, { variant: 'text-md/medium' }, props.label),
			h(D.Text, { variant: 'text-md/normal', color: 'text-muted' }, props.valueText),
		),
		props.hint ? h(D.Text, { variant: 'text-xs/normal', color: 'text-muted', style: { marginTop: 2 } }, props.hint) : null,
		// The slider gets its own row so its knob never sits on the label.
		h(
			ReactNative.View,
			{ style: { marginTop: 12, height: 36, justifyContent: 'center' } },
			h(D.Slider, {
				value: props.value,
				minimumValue: props.min,
				maximumValue: props.max,
				step: props.step,
				onValueChange: props.onChange,
			}),
		),
	)
}

/**
 * A Discord action sheet. Content goes in the bottom-sheet library's own scroll view so long lists
 * (like all the voices) scroll instead of running off the screen.
 */
const Sheet = (title: string, subtitle: string | undefined, ...children: any[]) => SheetWith({ title, subtitle }, ...children)

/** A Discord sheet; `trailing` puts a button in the header's top-right corner. */
const SheetWith = (head: { title: string; subtitle?: string; trailing?: any }, ...children: any[]) => {
	const Scroll: any = (BottomSheet as any)?.BottomSheetScrollView ?? ReactNative.ScrollView
	return h(
		D.ActionSheet,
		{ scrollable: true, startExpanded: true },
		h(
			Scroll,
			{ contentContainerStyle: { paddingBottom: 48 }, showsVerticalScrollIndicator: false, keyboardShouldPersistTaps: 'handled' },
			h(D.BottomSheetTitleHeader, head),
			h(D.Stack, { spacing: 16 }, ...children),
		),
	)
}

// ------------------------------------------------------------------ sheets

function MainSheet() {
	const [s, refresh] = useVc()
	if (!s) return Sheet('Voice changer', 'Not ready yet. Join a call and try again.')
	return Sheet(
		'Voice changer',
		s.extras ? `${s.title} · ${s.extras}` : s.title,
		h(
			D.TableRowGroup,
			null,
			h(D.TableRow, {
				label: 'Voices',
				subLabel: s.presets.find(p => p.active)?.name ?? (s.preset === 0 ? 'Off' : s.voices[s.preset]),
				arrow: true,
				onPress: () => open(VoiceSheet, 'voice-changer-voices'),
			}),
			h(D.TableSwitchRow, {
				label: 'Hear yourself',
				subLabel: 'Plays your changed voice in your headphones',
				value: s.monitor,
				onValueChange: (on: boolean) => {
					const err = call('setMonitor', [on])
					if (err) toast(err)
					refresh()
				},
			}),
		),
		h(
			D.TableRowGroup,
			null,
			h(D.TableRow, {
				label: 'Fine-tune',
				subLabel: s.extras || 'Pitch, voice size, distortion, volume, robot',
				arrow: true,
				onPress: () => open(FineTuneSheet, 'voice-changer-fine'),
			}),
			h(D.TableRow, {
				label: 'Play into call',
				subLabel: s.music.state !== 'Idle' ? `♪ ${s.music.title}` : 'Play a song from your phone to everyone',
				arrow: true,
				onPress: () => open(MusicSheet, 'voice-changer-music'),
			}),
		),
		h(D.Button, {
			text: 'Reset to normal voice',
			variant: 'secondary',
			onPress: () => {
				call('reset')
				refresh()
			},
		}),
	)
}

/** All voices in one Discord radio list, then "More voices", then your own voices. */
function VoiceSheet() {
	const [s, refresh] = useVc()
	if (!s) return Sheet('Voices', undefined)
	const pick = (v: number) => {
		call('setPreset', [v])
		refresh()
	}
	const more = s.more.filter(i => i !== 0)
	const inMore = more.includes(s.preset)
	const main = [0, ...s.main.filter(i => i !== 0)]
	return SheetWith(
		{
			title: 'Voices',
			subtitle: s.extras ? `${s.title} · ${s.extras}` : s.title,
			trailing: h(D.Button, {
				text: inMore ? `More · ${s.voices[s.preset]}` : 'More',
				size: 'sm',
				variant: inMore ? 'primary' : 'secondary',
				onPress: () => open(MoreVoicesSheet, 'voice-changer-more'),
			}),
		},
		h(
			D.TableRadioGroup,
			{ title: 'Voices', value: main.includes(s.preset) && !s.presets.some(p => p.active) ? s.preset : -1, onChange: pick },
			...main.map(i => h(D.TableRadioRow, { key: `v${i}`, label: i === 0 ? 'Off' : s.voices[i], value: i })),
		),
		h(YourVoices, { s, refresh }),
	)
}

function MoreVoicesSheet() {
	const [s, refresh] = useVc()
	if (!s) return Sheet('More voices', undefined)
	const more = s.more.filter(i => i !== 0)
	return Sheet(
		'More voices',
		s.extras ? `${s.title} · ${s.extras}` : s.title,
		h(
			D.TableRadioGroup,
			{
				title: 'More voices',
				value: more.includes(s.preset) && !s.presets.some(p => p.active) ? s.preset : -1,
				onChange: (v: number) => {
					call('setPreset', [v])
					refresh()
				},
			},
			...more.map(i => h(D.TableRadioRow, { key: `m${i}`, label: s.voices[i], value: i })),
		),
		h(
			D.TableRowGroup,
			{ title: 'AI voices' },
			h(D.TableRow, {
				label: 'Make a voice with Fish AI',
				subLabel: 'Step-by-step guide: clone a voice and play it in calls',
				arrow: true,
				onPress: () => open(FishGuideSheet, 'voice-changer-fish'),
			}),
		),
	)
}

/** One numbered step of a guide, in a Discord card. */
function GuideStep(props: { n: number; title: string; body: string; children?: any }) {
	return h(
		D.Card,
		null,
		h(
			ReactNative.View,
			{ style: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 } },
			h(D.Text, { variant: 'heading-md/bold', color: 'text-brand' }, String(props.n)),
			h(D.Text, { variant: 'heading-md/semibold', style: { flex: 1 } }, props.title),
		),
		h(D.Text, { variant: 'text-sm/normal' }, props.body),
		props.children ? h(ReactNative.View, { style: { marginTop: 12 } }, props.children) : null,
	)
}

const openUrl = (url: string) => {
	try {
		ReactNative.Linking.openURL(url)
	} catch {
		Clipboard.setString(url)
		toast('Link copied')
	}
}

/** Teaches making a cloned voice on fish.audio and using it in Discord. The plugin itself never contacts Fish. */
function FishGuideSheet() {
	return Sheet(
		'Make a voice with Fish AI',
		'Clone a voice on fish.audio, then play what it says in calls',
		h(
			D.Card,
			null,
			h(
				D.Text,
				{ variant: 'text-sm/normal', color: 'text-muted' },
				'Fish AI voices aren’t live like the voices above. You type what the voice should say, Fish makes an audio clip, and you play that clip in Discord. Everything happens on fish.audio; this plugin never sends your voice anywhere.',
			),
		),
		h(GuideStep, {
			n: 1,
			title: 'Record a sample',
			body: 'Record 30 to 45 seconds of one person talking clearly: a quiet room, no music, no other voices. Your phone’s voice recorder works fine. Only use your own voice, or someone who said yes.',
		}),
		h(
			GuideStep,
			{
				n: 2,
				title: 'Sign in to Fish Audio',
				body: 'Open fish.audio in your browser and sign in or make an account. Making clips uses Fish credits; check your balance on their site.',
			},
			h(D.Button, { text: 'Open fish.audio', variant: 'secondary', size: 'sm', onPress: () => openUrl('https://fish.audio') }),
		),
		h(
			GuideStep,
			{
				n: 3,
				title: 'Create the voice',
				body: 'Go to voice cloning (Create Voice), upload your recording, give the voice a name and keep it private. Wait until it says it’s ready.',
			},
			h(D.Button, {
				text: 'Open voice cloning',
				variant: 'secondary',
				size: 'sm',
				onPress: () => openUrl('https://fish.audio/app/voice-cloning'),
			}),
		),
		h(GuideStep, {
			n: 4,
			title: 'Make it say something',
			body: 'Open text to speech, pick your new voice, type what it should say and generate. Listen, tweak the text if it sounds off, then download the clip as an MP3.',
		}),
		h(GuideStep, {
			n: 5,
			title: 'Use it in Discord',
			body: isIOS
				? 'Send the MP3 in any chat or DM as a file so people can play it. (Playing clips straight into a call is Android-only for now.)'
				: 'In a call, open Voice changer → Play into call and pick the MP3. Everyone in the call hears it. You can also send the MP3 in any chat as a file.',
		}),
		h(
			D.Card,
			null,
			h(D.Text, { variant: 'text-sm/semibold', style: { marginBottom: 4 } }, 'Keep it fair'),
			h(
				D.Text,
				{ variant: 'text-sm/normal', color: 'text-muted' },
				'Don’t clone celebrities or anyone without their permission, and don’t use a cloned voice to trick people into thinking someone said something. Fish’s own rules ban that too.',
			),
		),
		!isIOS
			? h(D.Button, {
					text: 'Go to Play into call',
					variant: 'primary',
					onPress: () => open(MusicSheet, 'voice-changer-music'),
				})
			: null,
	)
}

/** Voices people made themselves (saved presets), plus making, importing and sharing them. */
function YourVoices({ s, refresh }: { s: VcState; refresh: () => void }) {
	const preset = (...args: any[]) => call('presets', args)
	return h(
		D.Stack,
		{ spacing: 16 },
		s.presets.length
			? h(
					D.TableRowGroup,
					{ title: 'Your voices' },
					...s.presets.map((p, i) =>
						h(
							D.ContextMenu,
							{
								key: `p${i}-${p.name}`,
								title: p.name,
								triggerOnLongPress: true,
								items: [
									{
										label: 'Share code',
										action: () => {
											const code: string = preset('share', i)
											if (code) {
												Clipboard.setString(code)
												toast(`Code copied. Paste it in chat so friends can import “${p.name}”.`)
											}
										},
									},
									{
										label: 'Delete',
										variant: 'destructive',
										action: () => {
											preset('delete', i)
											refresh()
										},
									},
								],
							},
							(triggerProps: any) =>
								h(D.TableRow, {
									...triggerProps,
									label: p.name,
									subLabel: p.active ? 'In use · hold to share or delete' : 'Hold to share or delete',
									onPress: () => {
										preset('apply', i)
										refresh()
									},
								}),
						),
					),
				)
			: null,
		h(
			D.TableRowGroup,
			{ title: s.presets.length ? undefined : 'Your voices' },
			h(D.TableRow, {
				label: 'Make your own voice',
				subLabel: 'Pick a voice, fine-tune it, then save it',
				arrow: true,
				onPress: () => open(MakeVoiceSheet, 'voice-changer-make'),
			}),
			h(D.TableRow, {
				label: 'Import a friend’s voice',
				subLabel: 'Paste the code they sent you',
				arrow: true,
				onPress: () => AlertActionCreators.openAlert('voice-changer-import', h(ImportAlert, { refresh })),
			}),
		),
	)
}

const FX_HINTS = [
	'Big room reverb and a slap echo',
	'Muffled, wobbly, bubbly',
	'Walkie-talkie: thin, crunchy, roger beep',
	'Loud, honky bullhorn',
	'Gritty growl with extra bass',
	'Wobbly sci-fi tremble',
	'Random stutters and skips',
	'Blown-out, way too loud mic',
]

/** Voice builder: effect layers mixed on top of the chosen voice, plus bass and treble. */
function BuilderExtras({ s, tweak, refresh }: { s: VcState; tweak: (what: string, v: any) => void; refresh: () => void }) {
	const fx = s.fx ?? []
	const names = s.fxNames ?? []
	const db = (v: number) => (Math.abs(v) < 0.25 ? '0 dB' : `${v > 0 ? '+' : ''}${Math.round(v)} dB`)
	return h(
		D.Stack,
		{ spacing: 16 },
		h(D.Text, { variant: 'text-md/semibold', style: { marginTop: 8 } }, 'Effects'),
		h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, 'Mix any of these in, as much as you want.'),
		...names.map((name, i) =>
			h(SliderCard, {
				key: `fx${i}`,
				label: name,
				valueText: fx[i] > 0.005 ? `${Math.round(fx[i] * 100)}%` : 'off',
				hint: FX_HINTS[i],
				value: Math.round((fx[i] ?? 0) * 100),
				min: 0,
				max: 100,
				step: 5,
				onChange: (v: number) => {
					call('setTweak', ['fx', i, v / 100])
					refresh()
				},
			}),
		),
		h(D.Text, { variant: 'text-md/semibold', style: { marginTop: 8 } }, 'Tone'),
		h(SliderCard, { label: 'Bass', valueText: db(s.bass ?? 0), value: s.bass ?? 0, min: -12, max: 12, step: 1, onChange: (v: number) => tweak('bass', v) }),
		h(SliderCard, { label: 'Treble', valueText: db(s.treble ?? 0), value: s.treble ?? 0, min: -12, max: 12, step: 1, onChange: (v: number) => tweak('treble', v) }),
		h(D.Button, {
			text: 'Clear effects and tone',
			variant: 'secondary',
			size: 'sm',
			onPress: () => tweak('clearFx', 0),
		}),
	)
}

/** Fine-tune sliders with a save button: how people build their own voice. */
function MakeVoiceSheet() {
	return h(FineTuneSheet, { making: true })
}

function FineTuneSheet({ making = false }: { making?: boolean } = {}) {
	const [s, refresh] = useVc()
	if (!s) return Sheet(making ? 'Make your own voice' : 'Fine-tune', undefined)
	const tweak = (what: string, v: number | boolean) => {
		call('setTweak', [what, v])
		refresh()
	}
	const size = -s.formantTweak // right = bigger-sounding person
	return Sheet(
		making ? 'Make your own voice' : 'Fine-tune',
		making ? `Starting from ${s.title}. Change the voice in Voices, adjust here, then save.` : `Adds to ${s.title}`,
		h(SliderCard, {
			label: 'Pitch',
			valueText: s.pitchTweak === 0 ? '0' : `${s.pitchTweak > 0 ? '+' : ''}${s.pitchTweak.toFixed(1)}`,
			value: s.pitchTweak,
			min: -12,
			max: 12,
			step: 0.5,
			onChange: (v: number) => tweak('pitch', v),
		}),
		h(SliderCard, {
			label: 'Voice size',
			valueText: size === 0 ? 'normal' : size > 0 ? `bigger ${Math.round(size)}%` : `smaller ${Math.round(-size)}%`,
			value: size,
			min: -40,
			max: 40,
			step: 1,
			onChange: (v: number) => tweak('formant', -v),
		}),
		h(SliderCard, {
			label: 'Distortion',
			valueText: `${Math.round(s.distortion * 100)}%`,
			value: Math.round(s.distortion * 100),
			min: 0,
			max: 100,
			step: 1,
			onChange: (v: number) => tweak('distortion', v / 100),
		}),
		h(SliderCard, {
			label: 'Volume',
			valueText: `${Math.round(s.volume * 100)}%`,
			value: Math.round(s.volume * 100),
			min: 0,
			max: 200,
			step: 5,
			onChange: (v: number) => tweak('volume', v / 100),
		}),
		h(
			D.TableRowGroup,
			null,
			h(D.TableSwitchRow, {
				label: 'Add robot',
				subLabel: s.baseRobot ? 'Robot voice already has it' : 'Robot effect on top of any voice',
				value: s.robot || s.baseRobot,
				disabled: s.baseRobot,
				onValueChange: (on: boolean) => tweak('robot', on),
			}),
		),
		making ? h(BuilderExtras, { s, tweak, refresh }) : null,
		h(D.Button, {
			text: 'Save as my voice',
			variant: making ? 'primary' : 'secondary',
			onPress: () => AlertActionCreators.openAlert('voice-changer-save', h(SavePresetAlert), refresh),
		}),
	)
}

const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

function MusicSheet() {
	const [s, refresh] = useVc()
	if (!s) return Sheet('Play into call', undefined)
	const m = s.music
	const active = m.state !== 'Idle'
	const music = (...args: any[]) => {
		const err = call('music', args)
		if (err) toast(err)
		refresh()
	}
	return Sheet(
		'Play into call',
		'Everyone in the call hears it, mixed with your voice',
		h(
			D.TableRowGroup,
			{ title: 'Now playing' },
			h(D.TableRow, {
				label: m.error ? 'Couldn’t play' : active ? m.title : 'Nothing playing',
				subLabel: m.error
					? m.error
					: active
						? `${m.state === 'Paused' ? 'Paused' : 'Playing'}${m.durationMs ? ` · ${fmt(m.positionMs)} / ${fmt(m.durationMs)}` : ''}`
						: 'Pick an audio file from your phone',
			}),
		),
		h(
			D.Stack,
			{ direction: 'horizontal', spacing: 8 },
			h(D.Button, { text: 'Pick a song', variant: 'primary', grow: true, onPress: () => music('pick') }),
			h(D.Button, {
				text: m.state === 'Paused' ? 'Resume' : 'Pause',
				variant: 'secondary',
				disabled: !active,
				onPress: () => music('pause'),
			}),
			h(D.Button, { text: 'Stop', variant: 'secondary', disabled: !active, onPress: () => music('stop') }),
		),
		h(SliderCard, {
			label: 'Music volume',
			valueText: `${Math.round(m.volume * 100)}%`,
			value: Math.round(m.volume * 100),
			min: 0,
			max: 100,
			step: 1,
			onChange: (v: number) => music('volume', v / 100),
		}),
	)
}

/** Paste box for a friend's voice code. Fills itself in if a code is already copied. */
function ImportAlert({ refresh }: { refresh: () => void }) {
	const [code, setCode] = React.useState('')
	const [error, setError] = React.useState('')
	React.useEffect(() => {
		Clipboard.getString()
			.then((t: string) => {
				const m = (t ?? '').match(/VC[12]\.[0-9A-Za-z]+\.[A-Za-z0-9_-]*/)
				if (m) setCode(m[0])
			})
			.catch(() => {})
	}, [])
	const close = () => AlertActionCreators.dismissAlert('voice-changer-import')
	const doImport = () => {
		const res: string = call('presets', ['import', code.trim()])
		if (res.startsWith('error:')) {
			setError(res.slice(6))
			return
		}
		toast(`Imported “${res}”`)
		refresh()
		close()
	}
	return h(D.AlertModal, {
		title: 'Import a friend’s voice',
		content: 'Paste the voice code they sent you. It starts with VC2. or VC1.',
		extraContent: h(D.TextInput, {
			placeholder: 'VC2.…',
			value: code,
			onChange: (t: string) => {
				setCode(t)
				setError('')
			},
			autoFocus: !code,
			autoCapitalize: 'none',
			autoCorrect: false,
			isClearable: true,
			status: error ? 'error' : 'default',
			errorMessage: error || undefined,
		}),
		actions: h(
			D.Stack,
			{ spacing: 8 },
			h(D.AlertActionButton, { text: 'Import', variant: 'primary', disabled: !code.trim(), onPress: doImport }),
			h(D.AlertActionButton, { text: 'Cancel', variant: 'secondary', onPress: close }),
		),
	})
}

function SavePresetAlert() {
	const [name, setName] = React.useState('')
	const save = () => {
		const res: string = call('presets', ['save', name])
		if (res.startsWith('error:')) toast(res.slice(6))
		else toast(`Saved “${res}”`)
		AlertActionCreators.dismissAlert('voice-changer-save')
	}
	return h(D.AlertModal, {
		title: 'Save this voice',
		extraContent: h(D.TextInput, { placeholder: 'Name', maxLength: 16, value: name, onChange: setName, autoFocus: true }),
		actions: h(
			D.Stack,
			{ spacing: 8 },
			h(D.AlertActionButton, { text: 'Save', variant: 'primary', onPress: save }),
			h(D.AlertActionButton, { text: 'Cancel', variant: 'secondary', onPress: () => AlertActionCreators.dismissAlert('voice-changer-save') }),
		),
	})
}

// ------------------------------------------------------------------ iOS (test build)
// On iPhone the voice engine is a separate tweak injected with Valenced. For now it only reports how
// Discord reads the mic, plus an optional robot test, so we know the real hook will work.

const isIOS = ReactNative.Platform?.OS === 'ios'

function iosStatus(): string {
	try {
		const r: any = callNativeMethodSync('jaxman.voicechanger.iosStatus' as any, [] as any)
		return typeof r === 'string' ? r : JSON.stringify(r)
	} catch {
		return ''
	}
}

function IosSheet() {
	const [status, setStatus] = React.useState(iosStatus)
	const [robot, setRobot] = React.useState(false)
	const [mommy, setMommy] = React.useState(false)
	React.useEffect(() => {
		const t = setInterval(() => setStatus(iosStatus()), 1000)
		return () => clearInterval(t)
	}, [])
	if (!status) {
		return Sheet(
			'Voice changer (iOS test)',
			'Voice engine tweak not found',
			h(D.Text, { variant: 'text-md/normal' }, 'Inject voicechanger-latest.deb together with Valenced when you sideload Discord, then reopen Discord.'),
		)
	}
	return Sheet(
		'Voice changer (iOS test)',
		'Join a call and talk for a few seconds',
		h(D.Card, null, h(D.Text, { variant: 'text-sm/medium' }, status)),
		h(
			D.TableRowGroup,
			null,
			h(D.TableSwitchRow, {
				label: 'Robot test',
				subLabel: 'Ask someone in the call if you sound like a robot',
				value: robot,
				onValueChange: (on: boolean) => {
					try {
						callNativeMethodSync('jaxman.voicechanger.iosRobot' as any, [on] as any)
					} catch {}
					setRobot(on)
					setStatus(iosStatus())
				},
			}),
			h(D.TableSwitchRow, {
				label: 'Mommy voice test',
				subLabel: 'The real Mommy voice from the Android version',
				value: mommy,
				onValueChange: (on: boolean) => {
					// pitch, distortion, volume, robot, flavor, formant, breath (same as Android presets)
					const args = on ? [2.5, 0.02, 1, false, 12, 1.076, 0] : [0, 0, 1, false, 0, 0, 0]
					try {
						callNativeMethodSync('jaxman.voicechanger.iosSetVoice' as any, args as any)
					} catch {}
					setMommy(on)
					setStatus(iosStatus())
				},
			}),
		),
		h(D.Button, {
			text: 'Copy report',
			variant: 'secondary',
			onPress: () => {
				Clipboard.setString(iosStatus())
				toast('Report copied')
			},
		}),
	)
}

// ------------------------------------------------------------------ call bar button

const HOOK_PATH = 'modules/voice_panel/native/controls/useControlsButtons.tsx'
const SOUNDBOARD_PATH = 'modules/voice_panel/native/controls/buttons/VoicePanelSoundboardButton.tsx'
const OUR_KEY = 'connected-voicechanger'

const cleanups: Array<() => unknown> = []
let soundboardExports: any

const openMain = () => open(isIOS ? IosSheet : MainSheet, 'voice-changer')

/** Our own Discord icon button, used whenever Discord's Soundboard button can't be borrowed. */
function FallbackButton() {
	return h(D.IconButton, {
		icon: h(SpeakerIcon, { color: '#dcdcdf' }),
		variant: 'secondary',
		size: 'lg',
		accessibilityLabel: 'Voice changer',
		onPress: openMain,
	})
}

/** Draws the voice button from Discord's Soundboard button, or our own if that isn't possible. */
function renderVoiceButton(template: any, args: any[]) {
	renderCalls++
	try {
		const desc = (v: any, d = 0): string => {
			if (v === null || v === undefined) return String(v)
			if (typeof v === 'function') return 'fn'
			if (typeof v !== 'object') return String(v)
			if (d > 2) return 'obj'
			if ('value' in v && Object.keys(v).length < 6) return `sv(${desc(v.value, d + 1)})`
			return `{${Object.keys(v).slice(0, 12).map(k => `${k}:${desc(v[k], d + 1)}`).join(',')}}`
		}
		lastRendered = `args: ${String(args[0])} | wrapperSpecs ${desc(args[1]?.wrapperSpecs)} | props ${desc(args[1]?.props)}`.slice(0, 900)
		if (template?.key === 'connected-soundboard') {
			const el: any = template.render(...args)
			const own: any = soundboardOriginalRender ? soundboardOriginalRender(...args) : null
			const elDesc = (e: any, d = 0): string =>
				React.isValidElement(e)
					? `${typeName((e as any).type)}[${Object.entries((e as any).props ?? {})
							.filter(([k]) => k !== 'children')
							.map(([k, v]) => `${k}=${desc(v, 1)}`)
							.join(';')
							.slice(0, 260)}]${d < 2 ? `(${React.Children.toArray((e as any).props?.children).map(c => elDesc(c, d + 1)).join(' ')})` : ''}`
					: String(e)
			lastRendered += ` || ours: ${elDesc(el)}`.slice(0, 500)
			if (React.isValidElement(el)) {
				const type: any = (el as any).type
				const isSoundboard = type === soundboardExports?.default || type?.name === 'SoundboardButton'
				lastRendered += ` isSB=${isSoundboard}`
				return isSoundboard ? React.cloneElement(el, { vcVoiceChanger: true }) : restyle(el)
			}
		}
		// No Soundboard in this call (no permission, DM, stage...): use Discord's Soundboard button
		// component directly if it's loaded, which falls back to our own button if it draws nothing.
		if (typeof soundboardExports?.default === 'function') return h(soundboardExports.default, { vcVoiceChanger: true })
	} catch {}
	return h(FallbackButton)
}

let lastKeys = ''
let lastFields = ''
let lastRendered = ''
let soundboardOriginalRender: any = null
const buttonTypes: Record<string, any> = {}
const isType = (el: any, name: string) => {
	// The Soundboard button is patched, so compare against what its module exports now.
	const t = name === 'soundboard' ? soundboardExports?.default : buttonTypes[name]
	return !!t && (el?.type === t || el?.type?.type === t)
}
let renderCalls = 0
let lastTree = ''
const typeName = (t: any): string => (typeof t === 'string' ? t : t?.displayName ?? t?.name ?? t?.type?.displayName ?? t?.type?.name ?? t?.render?.name ?? '?')
function describe(el: any, depth = 0): string {
	if (!React.isValidElement(el) || depth > 4) return ''
	const kids: any[] = React.Children.toArray((el.props as any).children)
	const inner = kids.map(k => describe(k, depth + 1)).filter(Boolean).join(' ')
	const key = typeof el.key === 'string' ? `#${el.key.replace(/^\.\$/, '')}` : ''
	return `${typeName(el.type)}${key}${inner ? `(${inner})` : ''}`
}
const keyOf = (el: any) => (typeof el?.key === 'string' ? el.key.replace(/^\.\$/, '') : '')
const isOurs = (el: any) => !!el?.props?.vcVoiceChanger || (typeof el?.key === 'string' && el.key.includes('voicechanger'))

/**
 * Some call layouts (group and DM calls) draw the buttons straight from a component instead of the
 * button list. Finds the row holding Discord's call buttons and puts the voice button after the
 * Soundboard (or before hang up, or at the end).
 */
function insertIntoRow(el: any, depth = 0): any {
	if (!React.isValidElement(el) || depth > 6) return null
	const kids: any[] = React.Children.toArray((el.props as any).children)
	if (!kids.length) return null
	const known = ['soundboard', 'mic', 'screenshare', 'video', 'disconnect']
	const keyed = (k: any) => keyOf(k).startsWith('connected-')
	if (kids.some(k => keyed(k) || known.some(n => isType(k, n)))) {
		// Not on the "Join Voice" bar: that row only has the mic and chat buttons.
		if (!kids.some(k => /soundboard|screenshare|video|disconnect/.test(keyOf(k)) || ['soundboard', 'screenshare', 'video', 'disconnect'].some(n => isType(k, n)))) return null
		if (kids.some(isOurs) || kids.some(k => keyOf(k) === OUR_KEY)) return el
		const sb = kids.findIndex(k => isType(k, 'soundboard') || keyOf(k) === 'connected-soundboard')
		let ours: any
		if (sb >= 0 && isType(kids[sb], 'soundboard')) ours = React.cloneElement(kids[sb], { key: OUR_KEY, vcVoiceChanger: true })
		else if (sb >= 0) {
			// A wrapper drawing the Soundboard entry: give it our entry instead.
			const props: any = { key: OUR_KEY }
			for (const [p, v] of Object.entries(kids[sb].props ?? {}))
				if ((v as any)?.key === 'connected-soundboard') props[p] = { ...(v as any), key: OUR_KEY, render: (...a: any[]) => renderVoiceButton(v, a) }
			ours = Object.keys(props).length > 1 ? React.cloneElement(kids[sb], props) : h(FallbackButton, { key: OUR_KEY })
		} else ours = h(FallbackButton, { key: OUR_KEY })
		const hang = kids.findIndex(k => isType(k, 'disconnect') || /disconnect/.test(keyOf(k)))
		const at = sb >= 0 ? sb + 1 : hang >= 0 ? hang : kids.length
		const out = [...kids]
		out.splice(at, 0, ours)
		return React.cloneElement(el, {}, ...out)
	}
	for (let i = 0; i < kids.length; i++) {
		const r = insertIntoRow(kids[i], depth + 1)
		if (r) {
			if (r === kids[i]) return el
			const out = [...kids]
			out[i] = r
			return React.cloneElement(el, {}, ...out)
		}
	}
	return null
}

/** Adds our button before "disconnect" and spreads the row evenly over the same width. */
function addButton(list: any): any {
	if (!Array.isArray(list)) {
		// Some call layouts hand back an object of button lists; add the button to each list.
		if (list && typeof list === 'object') {
			for (const k of Object.keys(list)) {
				const v = list[k]
				if (Array.isArray(v) && v.some(b => typeof b?.key === 'string' && b.key.startsWith('connected-'))) list[k] = addButton(v)
			}
		}
		return list
	}
	if (list.some(b => b?.key === OUR_KEY)) return list
	lastKeys = list.map(b => b?.key).join(', ')
	lastFields = list
		.map(b => `${String(b?.key).replace('connected-', '')}{${Object.entries(b ?? {}).map(([k, v]) => `${k}:${typeof v === 'function' ? 'fn' : typeof v === 'object' ? (v === null ? 'null' : 'obj') : String(v)}`).join(',')}}`)
		.join(' ')
	// Only in a call. The bar before joining ("Join Voice") has a connect button and no call buttons.
	const keys: string[] = list.map(b => String(b?.key ?? ''))
	const inCall = keys.some(k => /soundboard|screenshare|video|disconnect|hangup/i.test(k)) && !keys.some(k => /join|^connect(?!ed)/i.test(k.replace(/^(dis)?connected-/, '')))
	if (!inCall) return list
	const soundboard = list.find(b => b?.key === 'connected-soundboard')
	if (soundboard) soundboardOriginalRender = null
	const template = soundboard ?? list.find(b => b && !/disconnect/.test(b.key) && typeof b.render === 'function') ?? list[0]
	if (!template) return list
	const ours = { ...template, key: OUR_KEY, render: (...args: any[]) => renderVoiceButton(soundboard, args) }
	// Discord's visible row reads the same list (and button objects) it handed out, so the button
	// is added to that list itself and the spacing is changed on the same objects. A copy only
	// reached a hidden layer, which is why the button was drawn but never seen.
	const xs = list.map(b => b?.x).filter((x: any) => typeof x === 'number')
	const spread = xs.length === list.length
	const min = spread ? Math.min(...xs) : 0
	const max = spread ? Math.max(...xs) : 0
	const hangup = list.findIndex(b => b?.key === 'connected-disconnect')
	try {
		list.splice(hangup < 0 ? list.length : hangup, 0, ours)
		if (spread && list.length > 1)
			for (let i = 0; i < list.length; i++) {
				const x = min + ((max - min) * i) / (list.length - 1)
				try {
					list[i].x = x
				} catch {
					list[i] = { ...list[i], x }
				}
			}
		return list
	} catch {
		// Frozen list: fall back to a copy.
		const out = list.filter(b => b?.key !== OUR_KEY)
		out.splice(hangup < 0 ? out.length : hangup, 0, ours)
		if (spread && out.length > 1) for (let i = 0; i < out.length; i++) out[i] = { ...out[i], x: min + ((max - min) * i) / (out.length - 1) }
		return out
	}
}

/** Person speaking: head and shoulders with three lines from the mouth, at Discord's 24px icon size. */
function SpeakerIcon({ color }: { color: string }) {
	const box = (style: object) =>
		h(ReactNative.View, { style: { position: 'absolute', backgroundColor: color, ...style } })
	const line = (top: number, deg: number) =>
		box({ left: 15.5, top, width: 6.5, height: 2.2, borderRadius: 1.1, transform: [{ rotate: `${deg}deg` }] })
	return h(
		ReactNative.View,
		{ style: { width: 24, height: 24 } },
		box({ left: 3, top: 2.5, width: 10, height: 10, borderRadius: 5 }),
		box({ left: 0.5, top: 14, width: 15, height: 9, borderTopLeftRadius: 7.5, borderTopRightRadius: 7.5, borderBottomLeftRadius: 2, borderBottomRightRadius: 2 }),
		line(3.5, -35),
		line(7.4, 0),
		line(11.3, 35),
	)
}

/** Turns a rendered Soundboard button into the voice button: our icon, label and action. */
/**
 * Where you can't use the soundboard, Discord draws its Soundboard button switched off and faded.
 * The voice button is copied from it, so it's switched back on and made fully visible.
 */
const ON = { disabled: false, isDisabled: false, accessibilityState: { disabled: false } }
function forceOn(el: any, depth = 0): any {
	if (!React.isValidElement(el) || depth > 3) return el
	const p: any = el.props ?? {}
	const extra: any = {}
	for (const k of Object.keys(ON)) if (k in p) extra[k] = (ON as any)[k]
	if (p.style) extra.style = [p.style, { opacity: 1 }]
	if ('pointerEvents' in p && p.pointerEvents !== 'auto') extra.pointerEvents = 'auto'
	const kids = p.children
	if (React.isValidElement(kids)) return React.cloneElement(el as any, extra, forceOn(kids, depth + 1))
	if (Array.isArray(kids)) return React.cloneElement(el as any, extra, ...kids.map((k: any) => forceOn(k, depth + 1)))
	return Object.keys(extra).length ? React.cloneElement(el as any, extra) : el
}

/** Finds the Soundboard icon inside the button and swaps in the voice icon, wherever it sits. */
const ICON_COLOR = '#ffffff' // same as the other call buttons (the switched-off Soundboard icon is faded)
const isIconEl = (el: any) => {
	if (!React.isValidElement(el)) return false
	const t: any = (el as any).type
	const name = typeof t === 'string' ? '' : (t?.displayName ?? t?.name ?? t?.type?.displayName ?? t?.type?.name ?? '')
	const p: any = el.props ?? {}
	return /Icon$/.test(name) || (('color' in p || 'size' in p) && !('children' in p) && !('onPress' in p))
}
function swapIcon(el: any, depth = 0): [any, boolean] {
	if (!React.isValidElement(el) || depth > 5) return [el, false]
	if (isIconEl(el)) {
		const p: any = el.props ?? {}
		return [h(SpeakerIcon, { color: ICON_COLOR, size: p.size, width: p.width, height: p.height, style: p.style }), true]
	}
	const kids = (el.props as any)?.children
	if (kids === undefined || kids === null || typeof kids === 'string') return [el, false]
	const arr = React.Children.toArray(kids)
	for (let i = arr.length - 1; i >= 0; i--) {
		const [nk, done] = swapIcon(arr[i], depth + 1)
		if (done) {
			const out = [...arr]
			out[i] = nk
			return [React.cloneElement(el as any, {}, ...out), true]
		}
	}
	return [el, false]
}

function restyle(result: any) {
	if (!React.isValidElement(result)) return result
	result = forceOn(result)
	let [swapped, done] = swapIcon(result)
	if (!done) {
		// No icon found: put the voice icon in as the button's content.
		swapped = React.cloneElement(result as any, {}, h(SpeakerIcon, { color: ICON_COLOR }))
	}
	return React.cloneElement(swapped as any, { onPress: openMain, disabled: false, accessibilityLabel: 'Voice changer', accessibilityHint: 'Opens voices and effects' })
}

/** Settings page: a way in that never depends on the call bar. */
function Settings() {
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, gap: 12 } },
		h(D.Text, { variant: 'text-md/normal' }, 'In a voice call, tap the voice button in the call controls (next to hang up). You can also open it from here any time.'),
		h(D.Button, { text: 'Open Voice Changer', variant: 'primary', size: 'lg', onPress: openMain }),
		h(D.Text, { variant: 'text-xs/normal', color: 'text-muted' }, `Call buttons last seen: ${lastKeys || 'none yet (join a call first)'} · voice button drawn ${renderCalls}× · row: ${lastTree || 'not seen'} · ${lastRendered}`),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		cleanups.push(
			getModuleWithImportedPath(HOOK_PATH, (exports: any) => {
				cleanups.push(after(exports, 'default', addButton))
			}) as unknown as () => unknown,
		)
		const B = 'modules/voice_panel/native/controls/buttons/'
		for (const [name, file] of [
			['mic', 'VoicePanelMicButton'],
			['screenshare', 'VoicePanelScreenshareButton'],
			['video', 'VoicePanelVideoButton'],
			['disconnect', 'VoicePanelDisconnectCancelButton'],
		])
			cleanups.push(
				getModuleWithImportedPath(`${B}${file}.tsx`, (e: any) => {
					buttonTypes[name] = e?.default
				}) as unknown as () => unknown,
			)
		cleanups.push(
			getModuleWithImportedPath('modules/voice_panel/native/controls/VoicePanelVoiceControlsButtons.tsx', (e: any) => {
				const key = typeof e?.default === 'function' ? 'default' : Object.keys(e ?? {}).find(k => typeof e[k] === 'function')
				if (!key) return
				cleanups.push(
					after(e, key, (result: any) => {
						try {
							lastTree = describe(result).slice(0, 600)
							return insertIntoRow(result) ?? result
						} catch {
							return result
						}
					}),
				)
			}) as unknown as () => unknown,
		)
		cleanups.push(
			getModuleWithImportedPath(SOUNDBOARD_PATH, (exports: any) => {
				soundboardExports = exports
				cleanups.push(
					instead(exports, 'default', function (this: any, args: any[], original: any) {
						if (!args?.[0]?.vcVoiceChanger) return original.apply(this, args)
						let result: any = null
						try {
							result = original.apply(this, args)
						} catch {}
						return React.isValidElement(result) ? restyle(result) : h(FallbackButton)
					}),
				)
			}) as unknown as () => unknown,
		)
	},
	stop() {
		for (const c of cleanups.splice(0)) {
			try {
				c()
			} catch {}
		}
		try {
			ActionSheetActionCreators.hideActionSheet('voice-changer')
		} catch {}
	},
})

declare module '@valenced/modules/native' {
	export interface NativeMethods {
		'jaxman.voicechanger.status': [args: [], returnValue: Record<string, unknown>]
		'jaxman.voicechanger.isActive': [args: [], returnValue: boolean]
		'jaxman.voicechanger.state': [args: [], returnValue: string]
		'jaxman.voicechanger.setPreset': [args: [index: number], returnValue: string]
		'jaxman.voicechanger.setTweak': [args: [what: string, value: number | boolean], returnValue: string]
		'jaxman.voicechanger.reset': [args: [], returnValue: string]
		'jaxman.voicechanger.setMonitor': [args: [on: boolean], returnValue: string]
		'jaxman.voicechanger.music': [args: any[], returnValue: string]
		'jaxman.voicechanger.presets': [args: any[], returnValue: string]
	}
}
