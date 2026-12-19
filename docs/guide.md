# OwnRefine user guide

[Overview](../README.md) · [First Sites deployment](first-sites-deploy.md) · [Linux setup](#run-on-linux)

## Choose a deployment

| | ChatGPT Sites | Linux with Docker Compose |
|---|---|---|
| Access | Your ChatGPT account, owner only | One owner via HTTP Basic authentication |
| Storage | A dedicated D1 database and R2 bucket | SQLite and files in a persistent volume |
| Compilation | BusyTeX in the browser | TeX Live in a separate container |
| AI revision workflow | Connect your AI agent via MCP or exchange patches manually | Exchange patches manually from the sidebar |

Each installation starts empty. Your papers, comments, credentials and storage stay outside this repository.

## Connect an existing Site

**Already deployed?** If you only need to connect the plugin, try this prompt.

> Find my existing OwnRefine Site, verify ownership and match its plugin ID. Help me connect that plugin through Plugins, list its tools and call paper_review_list. Do not create another Site or plugin.

If the tools are missing, select the connected plugin in a new chat. Check the instance when multiple plugins expose the same tool names.

## Review your first paper

1. Create a project, upload the folder including figures, bibliography, class and style files, and select the main .tex file.
2. Open the project and compile. Select text on the PDF to add notes. OwnRefine reuses saved proofs and remembers reading progress.
3. Ask your connected AI assistant to address the selected batch, or use **Handoff details** in the sidebar to exchange a patch manually. Keep the project open for compilation. A staged patch becomes a revision only after successful compilation.
4. Review the changes and use the archived note to jump to the corresponding revision. Figure changes have dashed green outlines.

### Prompts for your AI agent

> Create a project called Sample Paper, import the attached source ZIP with its folder structure intact and make main.tex the main manuscript.

> Read the file tree and current main manuscript of Sample Paper. Summarize Section 2. Do not claim notes or edit files.

> Address the current batch of notes in Sample Paper in one revision. Preserve unrelated wording. Check whether the result is applied after I open the project. Report any unresolved notes.

### How AI agents use MCP on Sites

| Purpose | Tools |
|---|---|
| List projects or inspect a batch | `paper_review_list` |
| Read the current tree or text without claiming a batch | `paper_project_files`, `paper_project_read` |
| Create a project and import files | `paper_project_create`, `paper_project_upload` |
| Permanently delete an explicitly authorized project | `paper_project_delete` |
| Claim an authorized batch, read its frozen source and submit exact replacements | `paper_review_claim`, `paper_review_source`, `paper_review_submit` |

Omit `path` to read the main file. For longer UTF-8 files (up to 4 MiB), use `first_line` and `line_count`. Each call allows up to 400 lines and 36,000 characters. Reduce the range for long paragraphs. Check the ETag and source version between reads. A submission marked `staged` still needs the browser to compile it. Verify `applied` before reporting success.

## Reading and project settings

The reader supports English and Chinese, light and dark themes, and saved reading positions. Downloads preserve the original PDF. You can also exchange patches manually without MCP.

To permanently delete a project, open its **Settings** and select **Delete project**, then enter its exact name. This removes its source files, proofs, revisions, annotations and reading history from the server. The private Sites MCP tool `paper_project_delete` offers the same operation with explicit owner approval, project ID and exact title. Back up anything you want to keep first.

## Run on Linux

Install Git, OpenSSL, Docker Engine and Compose v2. Run these commands once for a fresh installation.

```sh
git clone https://github.com/Cliffwq/OwnRefine.git
cd OwnRefine
cp .env.example .env
install -d -m 0700 .secrets
( umask 077; set -C; openssl rand -hex 32 > .secrets/owner-password )
chmod 0444 .secrets/owner-password
docker compose up -d --build
docker compose ps
```

Open http://127.0.0.1:8090 and sign in as `owner` with the generated password in `.secrets/owner-password`. Keep the parent directory at mode 0700. For remote access run the following on your own computer, then open the same local address.

```sh
ssh -N -L 8090:127.0.0.1:8090 your-user@your-server
```

Keep the service bound to loopback. For a domain use an HTTPS reverse proxy, preserve Host, Origin and Authorization, and set `PROOF_ORIGIN` to the exact HTTPS origin. Only compile trusted projects. The self-hosted compiler runs one job at a time and supports pdfLaTeX and BibTeX. Projects are limited to 100 MiB, individual uploads and output PDFs to 24 MiB each. Include required custom classes and styles. XeLaTeX and Biber are not bundled.

## Updates and development

Back up the data volume before updating. For an existing installation, set COMPOSE_PROJECT_NAME in .env to the original project name (previous default: paper-proof-studio) before running any Compose command. This preserves the existing data volume. Avoid `docker compose down -v`, which deletes volumes. See [backup and restore](self-host.md). For an existing Site, use the [release procedure](sites-release.md) and this prompt.

> Update my existing OwnRefine Site from https://github.com/Cliffwq/OwnRefine at the commit I specify. Follow docs/sites-release.md. Preserve its URL, owner-only access, storage and MCP connection. Verify that the existing projects are still accessible. Do not initialize a new Site.

Use Node.js 24. No npm dependencies are required.

```sh
npm test
npm run build
npm run build:selfhost
npm run test:integration  # also needs pdfLaTeX, BibTeX and pdftotext
```

[Third-party notices](third-party.md) | [Source Sans 3 font license](../client/vendor/source-sans-3/LICENSE)
