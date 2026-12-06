# Jaxman's Plugins for Valenced

Repo link for Valenced: `https://sugar-stained.github.io/jaxmans-plugins/index.json`

Use that link, not this GitHub page's link. The GitHub page link gives an "Unexpected JSON token" error in Valenced.

Made with Claude (AI). Feel free to fork or rewrite, just credit this repo.

## Voice Changer (Android only)

Change your voice live in Discord calls from a button in the call bar. Voices: Mommy, Deep, Robot, Baby, High pitched, Annoying, plus Cave, Underwater, Walkie talkie, Demon, Alien, Glitch and Megaphone. Fine-tune sliders (pitch, voice size, distortion, volume, robot), Hear yourself, play songs into the call, presets with share codes. All UI is Discord's own components; audio never leaves the phone.

How it works: a native library hooks Discord's microphone (OpenSL ES) and runs the voice effects in C (`plugins/voice-changer/native`).

## Custom Home Icon

Replaces the Discord logo on the home button (top of the server list, opens your DMs) with any image you choose. Animated GIFs work.

JavaScript only, so it runs on Android and iOS. All settings UI uses Discord's own components. No network requests besides loading the image you pick.

## Use
1. Add this repo in Valenced and install **Custom Home Icon**.
2. Open its settings, paste a direct image link, pick a shape, tap **Save**.
3. **Use the normal Discord logo** puts it back.

## Recent Activity

Shows the PC-style Recent Activity cards on profiles: games and music, how long ago, Trending and Marathon badges. These cards already exist in Discord's mobile app behind a hidden experiment; the plugin switches it on, so everything you see is Discord's own UI.

## Birthdays

Save your friends' birthdays (pick them from your friends list) and get a reminder inside Discord on the day. Stored only on your phone.

## Translate

Hold any message and tap **Translate** to read it in your language (pick the language in the plugin's settings). Only the message you tap is sent to Google Translate.

## Shop Search

Search the Discord Shop by name, category or type instead of scrolling. Tap a result to open Discord's own item page.

## Smooth Stickers

Stops the sticker picker from lagging. With animated stickers on, they still move but load at a lighter size so scrolling stays smooth. Turn them off in the plugin settings and they sit still in the picker (hold one to see it move). Stickers in chat are never touched.

## Better Search

More filters for message search. Type `-has:image` (or video, link, file, embed, sticker, sound, poll) to leave those messages out, `-has:spoiler` to hide spoilers, or `has:spoiler` to only see them. You can also make any of these apply to every search in the plugin settings.

## User Tags

Like StaffTags, but you choose the tag. Hold a message and tap “Tag this person” to give its author your own tag and pick any color with Discord's own sliders (color, strength, brightness) or a hex code. It shows next to their name in chat, and only you can see it. Everyone you've tagged is listed in the plugin settings. You can also turn on staff tags there, which show Owner, Admin, Manager or Mod next to server staff based on their real permissions, in the same color as their name.

## Activity Players

See who's in an activity (like Wordle) from the channel list. Hold the channel and tap “See who's playing”, or tap the activity icon next to it, and a Discord sheet lists everyone playing.

## Clean Links

Removes tracking junk from links you send, like `?si=` and `utm_` on YouTube, Spotify, TikTok, Instagram, X, Reddit and Amazon. The link still goes to the same place.

## Link Check

Warns you before opening a link that looks like a scam: fake Nitro or Steam gifts, lookalike sites like dlscord or steamcommunlty, and disguised addresses. You can still open it if you want.

## Clean Chat

Hides join, boost, pin and other system messages in chat. Pick which ones in the settings.

## Quiet Hours

Turns on Do Not Disturb at the times you pick, and puts your status back after.

## Hide Words

Messages with words you choose get hidden behind a spoiler, so you only see them if you tap. Your own messages are never hidden.

## Exact Time

Shows the full date and time on messages instead of Today or Yesterday, with 24-hour and seconds options.

## License
GPL-3.0
