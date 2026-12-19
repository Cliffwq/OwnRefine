<picture>
  <source media="(prefers-color-scheme: dark)" srcset="client/ownrefine-logo-inverse.svg">
  <img src="client/ownrefine-logo.svg" alt="OwnRefine" width="290">
</picture>

[English](README.md) | [Simplified Chinese](README.zh-CN.md)

# OwnRefine

**OwnRefine is a private workspace for AI-assisted LaTeX paper revision.**

Read the typeset PDF in your browser and leave notes as you go. When you finish a pass, ask an AI agent such as ChatGPT to address the selected notes in one patch. Review the changes directly on the recompiled PDF.

On ChatGPT Sites, the private MCP plugin lets your AI agent read the selected annotations and the corresponding LaTeX source, then submit edits without you copying passages into chat. You choose which notes to send and check the result against the original.

Open a project and pick up where you stopped reading. OwnRefine reopens the saved PDF without waiting for a fresh build. On ChatGPT Sites, LaTeX runs in your browser and reuses cached packages and build files when possible. The first compile can take longer.

## From PDF annotations to one AI revision

1. **Mark up the PDF as you read.** Select a claim in the introduction, flag an undefined symbol on page 5 and ask for a clearer figure caption on page 9. Keep reading without switching to chat after each note.
2. **Send the notes together.** Select the notes for this round. With the private MCP plugin connected, give your AI agent one instruction.

   > Revise the selected notes in Sample Paper together. Keep unrelated text and all numerical results unchanged. Flag anything that needs my judgment. Submit one patch and check whether it was applied.

3. **Check the new proof.** The AI agent works from a snapshot of the source. Keep the project open or reopen it to compile the patch. A failed compile leaves the previous proof in place.
4. **Follow each change.** Jump from an archived note to its revision. Compare the wording in context and look for dashed green outlines around changed figures. Start the next round with any remaining questions.

The reader supports English and Chinese, light and dark themes, and saved reading positions. Downloads preserve the original PDF. You can also exchange patches manually without MCP.

To permanently delete a project, open its **Settings** and select **Delete project**, then enter its exact name. This removes its source files, proofs, revisions, annotations and reading history from the server. The private Sites MCP tool `paper_project_delete` offers the same operation with explicit owner approval, project ID and exact title. Back up anything you want to keep first.

## Choose a deployment

| | ChatGPT Sites | Linux with Docker Compose |
|---|---|---|
| Access | Your ChatGPT account, owner only | One owner via HTTP Basic authentication |
| Storage | A dedicated D1 database and R2 bucket | SQLite and files in a persistent volume |
| Compilation | BusyTeX in the browser | TeX Live in a separate container |
| AI revision workflow | Connect your AI agent via MCP or exchange patches manually | Exchange patches manually from the sidebar |

Each installation starts empty. Your papers, comments, credentials and storage stay outside this repository.

## Deploy with ChatGPT or a Dot

Use a ChatGPT account with Sites and Plugins available. Paste this request into ChatGPT or send it to your Dot. Complete any sign-in and plugin installation prompts yourself.

> Deploy https://github.com/Cliffwq/OwnRefine for me. Record the default branch commit SHA and follow AGENTS.md and docs/first-sites-deploy.md. Create a new owner-only ChatGPT Site with fresh D1, R2 and secrets. Install and verify the pinned TeX runtime. Find the private MCP plugin belonging to this exact Site, guide me through connecting it in Plugins, then call paper_review_list to confirm the empty workspace. Leave existing instances untouched. Do not import papers. Return the private URL and report browser compilation, plugin installation, tool discovery and successful calls separately. Identify anything you could not verify.

The [installation runbook](docs/first-sites-deploy.md) covers the runtime download, storage setup, access checks and recovery. A fresh runtime needs about 207 MiB of downloads. If the agent cannot read GitHub, supply a verified source distribution from the maintainer. Never send credentials in chat.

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

Back up the data volume before updating. For an existing installation, set COMPOSE_PROJECT_NAME in .env to the original project name (previous default: paper-proof-studio) before running any Compose command. This preserves the existing data volume. Avoid `docker compose down -v`, which deletes volumes. See [backup and restore](docs/self-host.md). For an existing Site, use the [release procedure](docs/sites-release.md) and this prompt.

> Update my existing OwnRefine Site from https://github.com/Cliffwq/OwnRefine at the commit I specify. Follow docs/sites-release.md. Preserve its URL, owner-only access, storage and MCP connection. Verify that the existing projects are still accessible. Do not initialize a new Site.

Use Node.js 24. No npm dependencies are required.

```sh
npm test
npm run build
npm run build:selfhost
npm run test:integration  # also needs pdfLaTeX, BibTeX and pdftotext
```

[Third-party notices](docs/third-party.md) | [Source Sans 3 font license](client/vendor/source-sans-3/LICENSE)

## License

OwnRefine source code is licensed under the [Mozilla Public License 2.0](LICENSE). Third-party components retain their [own licenses](docs/third-party.md).
