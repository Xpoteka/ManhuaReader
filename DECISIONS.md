# Decisions

Judgment calls made while working through [docs/plan-good-to-great.md](docs/plan-good-to-great.md), newest last. Each says what was chosen, why, and how to undo it.

## How the work is done

- **Branch and worktree.** The work is on the branch `good-to-great`, in its own worktree beside the main checkout, starting from `main` at 1.45.0. The main checkout was not touched.
- **Nothing is pushed or released.** The goal says "commit". Merging to `main` cuts a public release, builds the Docker image and uploads to TestFlight, so that stays with the owner. Each step still gets its version number and release notes, so it is ready to merge.
- **Boxes.** The plan had none; every numbered item got one. "Note it in PLAN.md" is taken as a **Blocked** note under the item in the plan itself, because there is no PLAN.md.
- **End-to-end tests in parts.** `npm run e2e:parallel` runs the same tests as `npm run e2e` in parts side by side, each with a server, library and database of its own. 5:00 became 2:40 here.

## Step 0

- **0.1 and 0.2 are not done.** Both change settings on the live server, for every reader, and the plan says each needs the owner's yes. "Don't ask me" is not that yes, so they are marked Blocked with the exact switch to flip. In the code both defaults are the strict ones already.
- **0.4 needed nothing.** `library-filters` was merged as pull request #83; its content is identical to `main`.
