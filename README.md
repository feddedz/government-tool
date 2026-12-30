# /government only

A Windows desktop app for looking at public, open sources in one place. It is an independent
hobby tool and is not affiliated with any government agency.

| Tab | What it does |
| --- | --- |
| **Globe** | [God's Eye View](https://github.com/bilawalsidhu/gods-eye-view): live flights, ships, satellites, cameras and more on a 3D globe. |
| **Cameras** | Map of thousands of cameras that road and city agencies publish. Pick one, or click any point, for the picture, the local emergency number, nearby police stations and their phone numbers, and the area in Google Maps. |
| **Image** | GPS and camera details stored in a photo, text on signs, a location estimate from the scene, reverse image search, and an edit check. |
| **People** | Opens a name, phone or address search on TruePeopleSearch in your browser. |
| **Settings** | Optional API keys, encrypted with Windows' own key storage. |

## Get the .exe

Open **Actions → Build Windows app**, choose the latest run, and download
`government-only-windows`. It holds a portable `.exe` and an installer. Neither is code-signed, so
Windows SmartScreen warns the first time: choose **More info → Run anyway**.

## Build it yourself

Needs Node 24 and git.

```sh
npm ci
npm run engine   # fetches and builds the pinned God's Eye View commit
npm start        # run the app
npm run dist     # make the .exe files in release/ (Windows)
```

`npm run dist:portable` makes only the portable `.exe` and also works on Linux. `npm test` runs the
tests. `npm run serve` serves the pages at <http://127.0.0.1:4180/gov/> for work in a browser.

## Keys

Everything except the location estimate works without keys.

- **Anthropic** (<https://platform.claude.com>): the location estimate. Pressing the button sends a
  resized copy of the photo, without metadata, to Anthropic. The model used needs 30-day data
  retention on the account.
- **Google Maps**: photorealistic globe, and better police phone numbers when *Places API (New)* is
  enabled. Without it the app uses OpenStreetMap, where many stations have no number listed.
- **Cesium ion, Mapillary, OpenAI, AISStream**: extra globe features.

## Limits, on purpose

- Only cameras their operators publish. It does not look for unsecured or private cameras.
- No face recognition, and no step that goes from a photo to a person's name.
- TruePeopleSearch opens in your browser, because the site does not allow automated collection.
- The nearest police station may not be the one responsible for an address. In an emergency call
  the emergency number.

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for licences. Some bundled data is for
non-commercial use only.
