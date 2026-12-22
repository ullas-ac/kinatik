# Attachments & Markdown Skills

## Standalone File Attachments

**Attachments** exist as a standalone block (`Blocks → Attach` or `+ → Attach` from any Agent) rather than inside `Input Trigger`.

- **Browser Drag-and-Drop**: Drag images, videos, audio files, PDFs, Office docs, code files, CSVs, or archives (up to **25 MB** per file via `POST /api/assets`) directly from OS Finder/Desktop onto:
  - the **Studio Canvas** (creates a standalone Attachment card wired to your flow),
  - an existing **Agent** or **Attachment** block (uploads and auto-wires into the Agent's `att_*` ports),
  - the **Attach** micro-tab dropzone, or
  - **Inspector → Attached Files**.
- **Clean Filename Badges**: Attachment boxes display filename, media classification (`image`, `video`, `audio`, `file`), and file size in KB without inline media preview clutter.

### Output Asset Delivery vs. Studio Download Prompt

When an Agent generates an image (`generate_image`) or writes a file (`[OUTPUT_FILE: /path/to/file]`):
- **External Output Trigger (`WhatsApp` or `Email`)**: Kinatik sends the binary file directly as a WhatsApp media/document attachment (`WhatsAppManager.sendAsset`) or SMTP email attachment.
- **Studio Logs Only**: Studio automatically displays a **Download Output** modal prompt on run completion plus persistent asset download links (`GET /api/assets/:id/download`) inside the **Logs** drawer.

---

## Markdown (`.md`) Skills

Open **Library → Skills** to create, import, and share reusable Markdown skills.

![Library Markdown Skills Management](/screenshots/08-library-skills.png)

### Four Ways to Manage Skills

1. **Create Inline**: Write Markdown instructions directly in **Library → Skills**.
2. **Upload Local `.md` File**: Upload any local `.md` file; YAML frontmatter (`name`, `description`) is extracted automatically.
3. **Import from GitHub URL (`POST /api/skills/import-github`)**:
   - Paste either a standard GitHub `blob` URL (`https://github.com/org/repo/blob/main/skills/review.md`) or `raw.githubusercontent.com` URL.
   - Works for **private repositories** automatically when a GitHub Personal Access Token (`GITHUB_PERSONAL_ACCESS_TOKEN`) is saved in **Connections** or via authenticated `gh` CLI on your machine.
4. **Export `.md`**: Download any skill card back out as a formatted `.md` file with frontmatter metadata.
