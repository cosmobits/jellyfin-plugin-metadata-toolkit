# Jellyfin Metadata Toolkit

A Jellyfin 12.4 plugin by **cosmobits** for editing movie metadata and artwork in the bundled Jellyfin Web client. It adds controls to the existing dialogs and selection menu. You can leave Jellyfin's web files untouched.

## Install

1. Open **Dashboard → Plugins → Manage Repositories** and add a repository named **cosmobits Metadata Toolkit** with this URL.

   ```text
   https://raw.githubusercontent.com/cosmobits/jellyfin-plugin-metadata-toolkit/main/manifest.json
   ```

2. Return to **Plugins**, select **Available** with **All** categories, install **Metadata Toolkit**, and restart Jellyfin.
3. Reload Jellyfin Web and sign in as an administrator. If an old tab still shows the previous controls, hard-refresh it.

For manual installation, stop Jellyfin and extract the [release ZIP](https://github.com/cosmobits/jellyfin-plugin-metadata-toolkit/releases/latest) into its own folder under the server's data directory, for example `plugins/Metadata Toolkit_1.2.0.0/`. Start Jellyfin and reload the browser.

## Smart Fill

Open **Edit metadata → Smart Fill** beside the file path. Review the suggested studio, release date and titles. Choose **Apply to editor** to populate the fields. Only **Save** writes the changes to Jellyfin. Smart Fill leaves other metadata, locks and artwork in place.

For example, `RiverStudio - The Journey. Sam & Kim (2012-09-13).mp4` suggests **RiverStudio**, **2012-09-13** and **2012**. Both title fields become **RiverStudio - The Journey. Sam & Kim**.

- **Studio** — The preview checks your server’s studio names for matches at the beginning or end, in brackets, or between spaced dashes. If none match, it suggests the first segment before a spaced dash. Review the suggestion, type a correction, or clear it to skip. New studios are added alongside existing ones. A name is never sent to an external lookup service.
- **Release date and year** — Smart Fill scans the whole filename for valid calendar dates with a four-digit year from 1800 through 2199. Supported examples include `20120913`, `13092012`, `2012-9-13`, `13.09.2012` and `13_09_2012`. For multiple dates or an ambiguous day and month such as `03-04-2012`, choose a date from the menu or keep the current values. A year alone does not supply a date.
- **Title and Sort title** — Smart Fill prefixes both titles with the selected studio, removes the chosen date and strips trailing resolution labels such as 720p or 1080p. A leading bracketed studio can use matching capitalization from the parent folder. Scene numbers are preserved. Uncheck **Set Title and Sort title** to keep both original fields.

Smart Fill applies to one item at a time. Fast Reset and bulk reset continue to use the whole filename without its extension.

## Reset one title

In **Edit metadata**, choose **Fast Reset** next to **Reset**. This runs Jellyfin's own Reset and then fills **Title** and **Sort title** from the filename. Review the result, make any further edits, then choose **Save**. **Cancel** discards the changes.

| Media path | Title and Sort title |
| --- | --- |
| `/movies/Summer_ A001.avi` | `Summer_ A001` |
| `D:\Movies\A.Movie (2024).final.mkv` | `A.Movie (2024).final` |

Only directories and the final extension are stripped. Items without a usable file path and extension are skipped. No media file is renamed.

## Reset selected movies

1. Select movies or standalone videos in the library and open the selection toolbar's **⋮** menu.
2. Choose **Fast Reset** and check the preview. If the selection count cannot be matched to the selected cards, the command stays hidden. Select a smaller group on the current page.
3. Leave **Also remove all images** off to preserve artwork. Turning it on checks and counts the artwork before confirmation.
4. Confirm once to save the eligible items. Keep the tab open until the summary appears. **Stop** leaves completed changes in place and skips remaining items.

**Bulk saves are permanent.** As with Jellyfin's Reset, this clears editable metadata including cast, studios, genres, tags, ratings, editable provider IDs and locks. Check any parental controls that rely on those fields. Back up important metadata before large edits. A later library refresh may repopulate metadata or artwork.

Items changed since preview are skipped when detected. Saves run one at a time. The results identify failures, including items where metadata was saved but artwork removal was incomplete. Avoid editing the same items in another session during a batch.

## Remove artwork

In **Edit images**, choose **Remove All** and confirm the image count once. This includes posters, backdrops and other item artwork. Chapter thumbnails are excluded. Jellyfin can permanently delete local image files alongside the video. If only some images are removed, retry **Remove All** or reopen the editor to review the remaining artwork.

## Compatibility

Targets Jellyfin Server 12.4 with its bundled Web client. The plugin serves embedded JavaScript and CSS through the server. Jellyfin's API authenticates edits. The controls are in English and require administrator access. Native apps and separately hosted Web clients do not automatically receive them. Uninstall through the dashboard and restart to remove the controls. Saved changes remain in the library.

## Development

Use .NET 10 SDK, Node.js 24 or later and Python 3.10 or later.

```sh
npm ci --ignore-scripts
npm test
dotnet test tests/Jellyfin.Plugin.MetadataToolkit.Tests --configuration Release
python3 scripts/package.py --no-build
```

The ZIP, SHA-256 file and local catalog are built under `artifacts/`. The optional end-to-end check needs a standalone 12.4 server with its bundled web directory, FFmpeg and a Playwright browser. It starts a temporary server on loopback and generates synthetic movies and artwork.

```sh
npx playwright install chromium
python3 tests/smoke.py --server /path/to/jellyfin --package artifacts/jellyfin-plugin-metadata-toolkit_1.2.0.0.zip
```

To test Firefox, run `npx playwright install firefox` and set `MTK_BROWSER=firefox` when running the same smoke test.

For a release, update the four-part version and release notes in `Directory.Build.props`, then push the corresponding `vX.Y.Z.W` tag on a tested commit. The release workflow publishes the ZIP and checksum first and then merges its catalog entry into `manifest.json` on main.
