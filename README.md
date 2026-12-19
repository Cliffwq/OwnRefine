<picture>
  <source media="(prefers-color-scheme: dark)" srcset="client/ownrefine-logo-inverse.svg">
  <img src="client/ownrefine-logo.svg" alt="OwnRefine" width="290">
</picture>

[English](README.md) | [Simplified Chinese](README.zh-CN.md)

**A self-hosted, AI-native LaTeX workspace for authors and AI agents.**

Read the PDF in your browser. Leave notes wherever you want a change, then ask your AI agent to revise the LaTeX in one pass. Review each edit on the page, next to the text it affects.

![OwnRefine shows three edits linked to three notes. In the abstract, “by a lot” becomes “from 4.0 to 3.4 minutes”.](docs/images/revision.png)

[Watch the walkthrough](#three-notes-one-revision) · [Get started](#get-started) · [User guide](docs/guide.md)

## Three notes, one revision

In *When Should a Bus Wait?*, the abstract says waiting time fell “by a lot.” The table gives exact numbers. Highlight the phrase and ask for those numbers. Keep reading, flag a vague explanation of the equation, and ask what *H* measures.

On ChatGPT Sites, give your connected agent one instruction through the private MCP plugin.

> Address all three notes in one revision. Use the numbers already in the table and leave the results unchanged.

The agent reads the source and submits a patch. Keep the project open or reopen it to compile. If compilation fails, the previous PDF stays available.

![Three notes accumulate in the sidebar. The revised PDF highlights the edits. Opening a related note takes you back to the original request.](docs/images/review.gif)

*Step-by-step browser captures from a sample project with fictional data.*

## Reviewing a paper

- **Pick up where you left off.** Reopen the saved PDF at your reading position. On Sites, incremental builds reuse cached packages and build files when possible.
- **Check changes in context.** Compare old and new wording, follow an archived note to its edits, and spot changed figures by their dashed green outlines.
- **Ask about the source.** On Sites, your agent can read a section or inspect the file tree through MCP without starting a revision.

## How it works on ChatGPT Sites

```mermaid
flowchart LR
    A["Author"] <-->|"PDF and notes"| B["Browser"]
    B <--> P["OwnRefine project"]
    C["AI agent"] <-->|"Source and edits"| M["Private MCP server"]
    M <--> P
```

## Get started

| Deployment | Compilation | How your agent returns edits |
| --- | --- | --- |
| [ChatGPT Sites](docs/first-sites-deploy.md) | BusyTeX in the browser | Private MCP plugin or manual patch |
| [Linux with Docker Compose](docs/guide.md#run-on-linux) | TeX Live in a separate container | Manual patch via **Handoff details** |

Each installation belongs to one owner and starts empty. Your papers and annotations stay out of this repository.

### Deploy with ChatGPT or a Dot

With Sites and Plugins available, copy the prompt below and follow the sign-in and connection prompts.

> Deploy https://github.com/Cliffwq/OwnRefine for me. Record the default branch commit SHA and follow AGENTS.md and docs/first-sites-deploy.md. Create a new owner-only ChatGPT Site with fresh D1, R2 and secrets. Install and verify the pinned TeX runtime. Find the private MCP plugin belonging to this exact Site, guide me through connecting it in Plugins, then call paper_review_list to confirm the empty workspace. Leave existing instances untouched. Do not import papers. Return the private URL and report browser compilation, plugin installation, tool discovery and successful calls separately. Identify anything you could not verify.

Already running OwnRefine? [Connect the plugin](docs/guide.md#connect-an-existing-site) or [update your installation](docs/guide.md#updates-and-development).

## Documentation

[First paper and agent prompts](docs/guide.md#review-your-first-paper) · [MCP tools](docs/guide.md#how-ai-agents-use-mcp-on-sites) · [Backups](docs/self-host.md) · [Sites updates](docs/sites-release.md) · [Development](docs/guide.md#updates-and-development)

## License

[MPL 2.0](LICENSE) · [Third-party notices](docs/third-party.md) · [Source Sans 3](client/vendor/source-sans-3/LICENSE)
