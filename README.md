<p align="center">
  <img src="docs/images/banner.png" alt="Strand: big downloads, split into parts, that pick up where they stopped. A download manager that runs inside Chrome." width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Chrome-116+-C8401C?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Chrome 116 or later">
  <img src="https://img.shields.io/badge/Manifest-V3-15202B?style=for-the-badge" alt="Manifest V3">
  <img src="https://img.shields.io/badge/Version-1.2.0-15202B?style=for-the-badge" alt="Version 1.2.0">
  <img src="https://img.shields.io/badge/Tracking-None-2B7A5C?style=for-the-badge" alt="No tracking">
</p>

<p align="center">
  <a href="#-install"><b>Install</b></a> &nbsp;•&nbsp;
  <a href="#-features"><b>Features</b></a> &nbsp;•&nbsp;
  <a href="#-how-to-use-it"><b>How to use it</b></a> &nbsp;•&nbsp;
  <a href="#-getting-the-most-speed"><b>Speed</b></a> &nbsp;•&nbsp;
  <a href="#-limits"><b>Limits</b></a> &nbsp;•&nbsp;
  <a href="#-privacy"><b>Privacy</b></a>
</p>

## 👀 Preview

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/manager-dark.png">
    <img src="docs/images/manager-light.png" alt="The Strand manager: a list of downloads with progress bars split into parts, and details for the selected file" width="100%">
  </picture>
  <br>
  <sub>Strand's own screens, filled with sample downloads. It follows your light or dark theme.</sub>
</p>

## 🚀 Install

| Step | What to do |
| :---: | --- |
| 1️⃣ | On this page, click **Code**, then **Download ZIP** |
| 2️⃣ | Unzip it and keep it somewhere permanent. Chrome loads the extension from that folder |
| 3️⃣ | Open `chrome://extensions` and turn on **Developer mode** (top right) |
| 4️⃣ | Click **Load unpacked** and select the `strand` folder |
| 5️⃣ | Pin Strand from the puzzle-piece menu |

> [!IMPORTANT]
> Turn off or remove other download manager extensions first. Only one can take over Chrome's downloads.

## ✨ Features

<p align="center">
  <img src="docs/images/parts.svg" alt="Animation: one file downloading in 12 parts at once, then joined into a finished file" width="100%">
</p>

<table>
  <tr>
    <td width="33%" valign="top"><h3>⚡ Several parts</h3>Splits a file and downloads the parts at the same time</td>
    <td width="33%" valign="top"><h3>⏯️ Pause and resume</h3>Continues unfinished downloads, even after Chrome restarts</td>
    <td width="33%" valign="top"><h3>🎬 Video detection</h3>Puts a download button on videos and lists media on the page</td>
  </tr>
  <tr>
    <td valign="top"><h3>🔗 Link grabber</h3>Lists every file on a page so you can pick the ones you want</td>
    <td valign="top"><h3>🌙 Scheduler</h3>Runs your queue at the hours and on the days you choose</td>
    <td valign="top"><h3>💬 AI chat files</h3>Saves files from ChatGPT, Claude, Gemini and Copilot</td>
  </tr>
  <tr>
    <td valign="top"><h3>🐢 Speed limit</h3>Keeps some of your connection free for everything else</td>
    <td valign="top"><h3>🗂️ Categories</h3>Sorts finished files into folders by type</td>
    <td valign="top"><h3>♻️ Refresh link</h3>Swaps an expired link and keeps the part you already have</td>
  </tr>
</table>

## 📖 How to use it

| To do this | Do this |
| --- | --- |
| ⬇️ Download a file | Click it as usual. Strand opens a window with the file details |
| ↩️ Let Chrome handle one file | Hold <kbd>Alt</kbd> while clicking, or choose **Use Chrome instead** |
| 🎬 Download a video | Point at the video and choose **Download video**, or open Strand from the toolbar |
| 🔗 Download many files from a page | Right-click the page and choose **Grab all links on this page** |
| 🔢 Add a numbered series | Add download, then use a range such as `https://site.com/photo[001-120].jpg` |
| ♻️ Rescue an expired link | Select the download, then **Refresh link** |
| 🌙 Run downloads at night | **Download later**, then turn on the schedule in Settings |

**Shortcuts:** <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd> opens the manager, <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>A</kbd> adds a download.

<table>
  <tr>
    <th width="38%">From the toolbar</th>
    <th width="62%">Adding a download</th>
  </tr>
  <tr>
    <td valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/popup-dark.png">
        <img src="docs/images/popup-light.png" alt="Toolbar popup with running downloads, media found on the page and quick switches" width="100%">
      </picture>
    </td>
    <td valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/add-dark.png">
        <img src="docs/images/add-light.png" alt="Add download window with address, file name, category, connections and folder" width="100%">
      </picture>
    </td>
  </tr>
</table>

### 🔗 Grab links from a page

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/links-dark.png">
    <img src="docs/images/links-light.png" alt="Link grabber listing the files found on a page, with seven selected" width="100%">
  </picture>
</p>

### 💬 Files from AI chats

Works on ChatGPT, Claude, Gemini and Copilot.

- **One file:** press the site's own download button. It lands in `Downloads/AI chats/`, in a folder named after the site.
- **Everything in a chat:** open the chat, click Strand in the toolbar, then **Get files from this chat**. It lists code blocks, images and download buttons.

> [!TIP]
> Scroll up first in long chats, because only the loaded part can be read. If Chrome asks to allow several downloads from the site, choose **Allow**.

Files you uploaded, and files with no download button, are not listed.

## 🧭 What happens when you click a file

```mermaid
flowchart TD
    A[You click a file] --> B{"Known file type,<br/>512 KB or larger?"}
    B -->|No| C[Chrome downloads it as usual]
    B -->|Yes| D{"Can the server<br/>send it in parts?"}
    D -->|No| C
    D -->|Yes| E[Strand shows the file details]
    E --> F[Parts download at the same time]
    F --> G["Saved to Downloads,<br/>sorted by category"]
```

You can change the size, the file types and the sites to skip in Settings.

## ⚡ Getting the most speed

<table>
  <tr>
    <td width="52%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/settings-dark.png">
        <img src="docs/images/settings-light.png" alt="Settings for connections, speed limit, schedule and saving" width="100%">
      </picture>
    </td>
    <td valign="top">
      <ul>
        <li>Keep <b>Connections per file</b> at 16 and <b>Limit total speed</b> off.</li>
        <li>For one large file, set <b>Files at the same time</b> to 1 so nothing else shares your line.</li>
        <li>If a site gets slower or refuses files, choose fewer connections for it in the Add download window.</li>
      </ul>
    </td>
  </tr>
</table>

## 🚧 Limits

**Not supported**

- YouTube, Netflix, Spotify, encrypted (DRM) video, live streams and DASH streams
- Downloads in Incognito windows

**Streamed videos**

- Some save as `.ts`. VLC plays them.
- If a site keeps sound separate, you get two files.

<details>
<summary><b>Limits set by Chrome</b></summary>

- Chrome opens at most 6 connections to one server. When a file needs no login, Strand opens a second set of 6, so up to 12 work at once. Files that need a login use 6.
- HTTP/2 servers share one or two connections between all parts.
- Files are saved inside Chrome's Downloads folder. For another place, tick **Ask where to save it**.
- A finished file is copied from Chrome's private storage to Downloads, so it briefly needs twice its size in free space.
- Downloads and the schedule run only while Chrome is open.

</details>

## 🔒 Privacy

Strand has no server and no tracking. Your list and settings stay in this Chrome profile.

| Permission | Why it is needed |
| --- | --- |
| Access to all sites, `webRequest`, `scripting` | Fetches files, finds videos and reads links from pages |
| `downloads`, `downloads.open` | Takes over Chrome's downloads, saves finished files and opens them |
| `storage`, `unlimitedStorage` | Keeps your settings, your list and unfinished parts |
| `offscreen` | Keeps downloads running with no Strand window open |
| `declarativeNetRequestWithHostAccess` | Tells file hosts which page a link came from, which many of them check |
| `alarms`, `notifications`, `contextMenus` | Runs the schedule, tells you when a file is done, adds the right-click menu |

<details>
<summary><b>📁 Project files</b></summary>

| File | Purpose |
| --- | --- |
| `strand/manifest.json` | Extension configuration (Manifest V3) |
| `strand/engine.js` | Download engine: parts, retries, resume and speed limit |
| `strand/background.js` | Takeover, video detection, scheduler, menus and saving |
| `strand/content.js` | Download button on videos |
| `strand/manager.html`, `manager.js` | Download manager and settings |
| `strand/popup.html`, `popup.js` | Toolbar popup |
| `strand/add.html`, `add.js` | Add download window |
| `strand/links.html`, `links.js` | Link grabber |
| `strand/offscreen.html`, `offscreen.js` | Hosts the engine in the background |
| `strand/shared.js`, `ui.js`, `ui.css` | Shared helpers and styling |
| `docs/images/` | Pictures used in this README |

</details>

<p align="center">
  <br>
  Made by <a href="https://github.com/lwpworkflow-hub"><b>Learn With Prasad Academy</b></a>
</p>
