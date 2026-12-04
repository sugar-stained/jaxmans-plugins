/**
 * Recent Activity: turns on the Recent Activity cards that Discord already ships in the mobile app
 * but keeps behind the "user_profile_recent_activity_native" experiment. Nothing here draws UI of its
 * own; the cards, badges and layout are all Discord's.
 */

import { Design } from '@valenced/discord/design'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { after, instead } from '@valenced/patcher'
import { React } from '@valenced/react'

const EXPERIMENT_PATH = 'modules/user_profile/experiments/UserProfileRecentActivityMobileExperiment.tsx'
const h = React.createElement as any
const D: any = Design

let status = 'Waiting for Discord to load the profile code. Open someone’s profile.'
const patched: string[] = []
const cleanups: Array<() => unknown> = []

/** Turns an experiment config on: `enabled` plus any other on/off switches it has. */
function forceOn(config: any) {
	if (!config || typeof config !== 'object') return config
	const out: any = { ...config, enabled: true }
	for (const k of Object.keys(out)) if (typeof out[k] === 'boolean') out[k] = true
	return out
}

function patchExperiment(exports: any) {
	for (const key of Object.keys(exports ?? {})) {
		const v = exports[key]
		// Hooks and helpers like useIsRecentActivityMobileEnabled / isRecentActivityMobileEnabled.
		if (typeof v === 'function' && /^(use)?(is|get|should)?.*(enabled|eligible)/i.test(key)) {
			cleanups.push(instead(exports, key, () => true))
			patched.push(key)
			continue
		}
		// Discord experiment objects: getConfig / getCurrentConfig / useConfig return { enabled, ... }.
		if (v && typeof v === 'object') {
			for (const m of ['getConfig', 'getCurrentConfig', 'useConfig']) {
				if (typeof v[m] === 'function') {
					cleanups.push(after(v, m, forceOn))
					patched.push(`${key}.${m}`)
				}
			}
		}
	}
	status = patched.length
		? 'On ✓ Open a profile to see Recent Activity. (Patched: ' + patched.join(', ') + ')'
		: `Found the experiment but couldn’t switch it on. Send this to the developer: ${Object.keys(exports ?? {}).join(', ')}`
}

function Settings() {
	const [, tick] = React.useState(0)
	React.useEffect(() => {
		const t = setInterval(() => tick(x => x + 1), 1000)
		return () => clearInterval(t)
	}, [])
	return h(
		D.Stack,
		{ spacing: 16, style: { padding: 16 } },
		h(
			D.Text,
			{ variant: 'text-md/normal' },
			'Shows Recent Activity on profiles, like on PC. Games you or others played on PC show up with how long ago, plus Trending and Marathon badges.',
		),
		h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, `Status: ${status}`),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		cleanups.push(getModuleWithImportedPath(EXPERIMENT_PATH, patchExperiment) as unknown as () => unknown)
	},
	stop() {
		for (const c of cleanups.splice(0)) {
			try {
				c()
			} catch {}
		}
		patched.length = 0
	},
})
