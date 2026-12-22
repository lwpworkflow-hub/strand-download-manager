# Strand Download Manager

A download manager that runs inside Chrome (version 116 or later).

## Install

1. Unzip this folder and keep it somewhere permanent. Chrome loads the extension from it.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Choose **Load unpacked** and select the `strand` folder.
4. Pin Strand from the puzzle-piece menu.

Turn off or remove other download manager extensions first. Only one can take over Chrome's downloads.

## Use

| To do this | Do this |
| --- | --- |
| Download a file | Click it as usual. Strand opens a window with the file details |
| Let Chrome handle one file | Hold Alt while clicking, or choose **Use Chrome instead** |
| Download a video | Point at the video and choose **Download video**, or open Strand from the toolbar |
| Download many files from a page | Right-click the page and choose **Grab all links on this page** |
| Save a file from ChatGPT or Claude | Press the site's own download button. It lands in `Downloads/AI chats/ChatGPT` or `/Claude` |
| Save everything in a chat | Open the chat, click Strand in the toolbar, then **Get files from this chat** |
| Add a numbered series | Add download, then use a range such as `https://site.com/photo[001-120].jpg` |
| Rescue an expired link | Select the download, then **Refresh link** |
| Run downloads at night | **Download later**, then turn on the schedule in Settings |

Shortcuts: Alt+Shift+D opens the manager, Alt+Shift+A adds a download.

## Getting the most speed

- Keep **Connections per file** at 16 and **Limit total speed** off.
- For one large file, set **Files at the same time** to 1 so nothing else shares your line.
- If a site gets slower or refuses files, choose fewer connections for it in the Add download window.

## Limits set by Chrome

- Chrome opens at most 6 connections to one server. When a file needs no login, Strand opens a second set of 6, so up to 12 work at once. Files that need a login use 6.
- HTTP/2 servers share one or two connections between all parts.
- Files are saved inside Chrome's Downloads folder. For another place, tick **Ask where to save it**.
- A finished file is copied from Chrome's private storage to Downloads, so it briefly needs twice its size in free space.
- Downloads and the schedule run only while Chrome is open.

## AI chats

Works on ChatGPT, Claude, Gemini and Copilot. **Get files from this chat** lists code blocks, images and download buttons.

- Scroll up first in long chats. Only the loaded part of a chat can be read.
- Chrome may ask to allow several downloads from the site. Choose Allow.
- Files you uploaded, and files with no download button, are not listed.

## Not supported

- YouTube, Netflix, Spotify, encrypted (DRM) video, live streams and DASH streams.
- Downloads in Incognito windows.
- Some streamed videos save as `.ts`. VLC plays them.
- If a site keeps sound separate from a streamed video, you get two files.

## Privacy

Strand has no server and no tracking. Your list and settings stay in this Chrome profile. Access to all sites is needed to fetch files, find videos and read links from pages.
