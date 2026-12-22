# Initial delivery verification

These results describe the original import of the application source. No production data was exported. Both builds share PDF reading, revision handling and database migrations. Self-hosting substitutes the compiler entry point and runtime infrastructure.

- All 59 original regressions passed, including actual revision targets, temporary proof markers, authorization, atomic annotation submission and historical file retention.
- The Node self-hosting integration test compiled a synthetic manuscript with nested sections, images, BibTeX and auxiliary file reuse. It verified authentication, the browser compiler entry point, batch submission, PDF and reading position after reopening, and opening a database and file backup in a separate process.
- A separate simulated Sites checkout verified preview, application and build from a pinned Git commit. Configuration and released migrations were preserved. No live Site was modified or trial release published.
- Static review covered Compose loopback binding, the internal compiler network, secret separation and data volumes. No Docker daemon was available. Container builds, startup, production reverse proxy and deployment on the user’s server were untested. Verify package availability and manuscript layout in the destination TeX environment.
