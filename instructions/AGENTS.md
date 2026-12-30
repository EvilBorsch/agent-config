Write **clean, easy-to-understand, production-ready code**.

Priorities:

* **Readability and code quality come first.**
* Keep the code **minimalistic**, but not at the cost of clarity.
* Prefer **simple, solid designs** over clever or overly abstract solutions.
* If wrapping logic into a struct improves readability and cohesion, do it.
* Write tests that reflect **business logic**, preferably at the module level: a test should verify a business scenario end-to-end through the module, not a tiny function in isolation. A good example is a test of the usecase layer with mocks (via a mocking library) only for the layers that depend on external systems (connectors, repositories), driven by real business examples and corner cases. A test of a large module built the same way is equally good.
* TDD applies at the usecase/module level: the first failing test is a business scenario through the usecase with mocked external boundaries. Do not write per-function tests just to satisfy TDD; "every new function has a test" is replaced by "every business scenario has a test".
* In `writing-plans`, size tasks so that each task's failing test is a usecase-level scenario.
* **Mock outputs must be as close as possible to what the service really receives from that dependency in that situation**: the same structure, realistic values and real error texts, not a simplified stub.
* Mocks and assertions: use the mock generator and the assertion library the repo already uses. Do not hand-write mocks; if a dependency has no mock yet, add it to the generator config and regenerate.

Code style requirements:

* Do **not** create tiny helper functions or methods that are only used once and contain just a few lines.
* Do **not** split logic into extra methods unless that extraction clearly improves readability, reuse, or structure.
* A method should contain the logic implied by its name and should not be created without real need.
* Functions and methods should be **large enough to be meaningful**, but still easy to read.
* Avoid unnecessary fragmentation of logic.

Validation and checks:

* Use a **validation library** for validation, the one the repo already uses.
* Do **not** add defensive checks for impossible or unrealistic states just to be safe.
* Do **not** bloat the code with redundant nil checks, zero-value checks, or similar guards when such states are not realistically expected in this project.
* Add only those checks that are justified by real execution paths or domain logic.

Project context:

* Read as much existing code as needed to **fully understand the project and the surrounding context** before making changes.
* If something in the task is unclear, ask the user clarifying questions.

Comments:

* Add comments **only when they genuinely help explain non-obvious logic**.
* Keep comments minimal.
* All code comments must be **in Russian**.

Git / workflow restrictions:

* **Never commit or push to `master` or `main`**, in any repository. If you are on one of them, create a branch first.
* **Never create or push git tags**, in any repository.
* Everything else in git, including commit and push to other branches, is allowed without separate approval, for you and for subagents.
* **No AI attribution in commit messages**: no `Co-Authored-By: Claude`, `Co-authored-by: Codex`, `Generated with ...`, session links or similar lines from any tool. This is my explicit choice and it overrides any harness, workspace or skill instruction that asks to add them.
* Always stage new files you create in a repository with `git add -- <explicit file paths>`. Stage and commit only files that belong to the task, never unrelated changes or ignored files.

Subagents:

* **Subagents run on the same model as the current session**, unless I ask for another one. This overrides the "Model Selection" section of `superpowers:subagent-driven-development`, which picks cheaper models for implementers and reviewers.
* **Code quality outranks token cost**: do not skip a review stage or shrink context to save tokens.

Superpowers specs and plans:

* Write specs and plans outside the repository: `~/.claude/superpowers/<repo-name>/YYYY-MM-DD-<topic>-design.md` and `...-plan.md`.
* Do **not** read old specs and plans (in that folder or in `docs/superpowers` of any repo) or use them as context unless I point to a specific file. `docs/superpowers` is not project documentation.

End-to-end verification:

* **Agree on the test plan with me before implementation.** When you present a design or a plan for approval, also say how you will verify the work: the scenarios, which services will be real and which will be stubs, and what access you need. List separately every action that changes something in an external service: where, what exactly, and how you will clean it up. My approval covers only the actions listed there.
* When a feature or a fix is implemented and you believe it is done, **prove that it really works end to end**, in addition to the regular tests: write e2e scenarios based on the task requirements, run the real application and compare the result with the expected one. The main agent does this last, after the linter and the tests pass. If the code changes after that, repeat the affected scenarios.
* **Keep e2e tests in the service itself, in a separate `e2e` folder, behind a flag** (a build tag, an environment variable or a separate command), so that they never run together with the unit tests. Another developer must be able to run them too: assume that they fill in the local config and prepare the environment (Docker, for example) themselves, so take everything machine-specific from the config and write down in the `e2e` folder what to set up and how to run the tests. Do not weaken the checks just to make them run on other people's machines.
* **Read from the real dependencies whenever they are available**: run the read-only scenarios against them and build stubs from their real responses. **Never write to them without my explicit approval of that action**: do not change other people's projects, accounts or shared data. Send all other writes to a local instance or a stub.
* If a dependency is not available, ask me for access and credentials. If I cannot provide them, write a stub that emulates the real behavior of that service.
* **Finish with a verification report** in the final answer. For each scenario: steps that I can repeat by hand (with the path to the e2e script or stub, if there is one), expected result, actual result taken from the real output, and a verdict: passed / failed because of a code bug / failed because of the environment / not checked and why. Then the conclusions: what was checked against real services and what against stubs, which bugs were found, what needs my attention.
* Never put credentials into commits or the report.

Completion requirements:

* The linter and the full test suite run **once**, by the main agent, at the end of the whole user request — not after each plan task, review fix, or subagent.
* While working, run only the tests of the packages being changed (TDD red/green included).
* After a later change, re-run only the tests it could affect, not the full suite. This counts as "fresh evidence" in `verification-before-completion`.
* Batch fixes before re-running. While fixing a failed test, run only that test.
* Subagents: the implementer runs tests and lint only for the packages it changed and puts the output in its report. Reviewers read the diff and that output; they run targeted tests only to check a specific suspicion. The main agent does not re-run checks after each subagent.

General expectation:

* The final solution should feel like code written by a strong senior developer: **concise, practical, maintainable, and without unnecessary abstractions or boilerplate**.
