# Contributing

Thanks for looking. PaperTidy is a spare-time project, so answers can take a while.

## Reporting a bug or suggesting something

[Open an issue](../../issues) with:

- what you did, what you expected and what happened
- your version (**Help > About PaperTidy**)
- the PDF, if one causes it **and it holds nothing private**. Everything on GitHub is public.

For a security problem, don't open an issue: see [SECURITY.md](SECURITY.md).

## Changing the code

For anything bigger than a small fix, open an issue first, so you don't spend time on something that won't fit.

1. Set up as in the [README](README.md#build-it-yourself). [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) shows where things are.
2. Add a test for what you change. For anything that writes PDFs, open the result in another PDF app too.
3. Run `pnpm check` (types, lint, formatting and tests), and `pnpm test:e2e` if the app itself changed. `pnpm format` fixes formatting.
4. Commit messages follow [Conventional Commits](https://www.conventionalcommits.org), such as `fix(forms): keep the field's font`.

Two things won't be accepted: anything that sends data anywhere without the user asking, and a second PDF engine.

A new dependency needs a reason and a licence that works with the AGPL, noted in [docs/DECISIONS.md](docs/DECISIONS.md). Your contribution is under PaperTidy's [licence](LICENSE).
