# Becker Bright: vision and principles

## Vision

**Me and my family can watch movies without the bad stuff.**

Every decision in this project is checked against that sentence. A feature earns its place only if it makes the sentence more true for the people watching. The movies are discs we own, collected together as a family, so the aim is that they stay watchable by everyone who loves them.

## Scope

The project turns movies and series that are mostly good and edifying into versions the family can watch, by removing the bad parts. It starts with what is easiest to change seamlessly.

**In scope for the first version**

- Movies and series from our own discs: about 120 Psych episodes and about 100 movies.
- Getting the video off the discs.
- Language: replacing bad words and phrases with dubbed clean ones, across a few filter categories.
- A server as the main way to exercise the system, with a thin WebSocket command-and-events channel. Use one message envelope for client-to-orchestrator and orchestrator-to-service communication, so a real client can be added later without introducing a second protocol.
- Showing every change to a reviewer, and letting family report anything that should be fixed.
- The untouched original is always kept, so edits can continue.

**Acknowledged, not tackled yet**

- Visual content such as cutting scenes. It fits the vision, but it is much harder to make seamless and needs the system to understand the picture. Movies with visually horrible content are mostly ones the family would not watch anyway.
- Some of the collection needs no edits at all (the G-rated movies). They should still appear in future viewing clients, but that is not a concern now.

**Explicitly not the goal**

- A fully hands-off system. It may guess and run on its own, but a person is always part of the loop.
- A polished product for other people. This is for our own discs only.
- A perfect result on the first try.

## Product principles

1. **Clean beats seamless, by a hair.** A bad word getting through is worse than an awkward dub, but only slightly. A dub that sounds slow-motion or like a different person is almost as bad. A slightly noticeable edit is acceptable.
2. **Review the edits, not the movies.** The owner reviews every change, and does not have time to watch every movie. Reviewing a movie must be far faster than watching it.
3. **Every change is visible.** Nothing is altered without the reviewer being able to see what changed, and nothing the reviewer approved is silently redone.
4. **The original is never lost.** Edits are stored separately from the original, so they can be revisited and redone at any time.
5. **Mistakes are reported, not hunted.** Anyone in the family can flag a problem. A report requires a reason, and the reporter may also rewrite the line. Fixes can be batched, and a perfect automatic fix is not expected in the first version.
6. **Filters are switchable.** Categories of content can be turned on and off, so where the line sits can change without rebuilding anything.
7. **It runs on its own, but never entirely.** The system can work through the library unattended and make best guesses. It never pretends to be fully hands-off, and one movie that cannot continue does not stop the rest.

## Engineering principles

The previous attempt drifted because an AI made structural decisions step by step, only to make things work. These principles exist to prevent that.

**Who decides what**

1. **The owner owns the overall structure.** The main objects and what each is responsible for are approved by the owner before any code is written.
2. **An AI may own the internals.** How a single module does its job can be delegated.
3. **Structure changes need approval.** If an AI wants a different structure, it asks first and does not quietly restructure.
4. **Small steps against the agreed structure.** One module at a time, each checked against the vision and these principles.
5. **Clear separation of concerns.** One module should be given all it needs to do its job and never reach outside itself. Code that is often repeated should be kept in a Utils module.

**How the code reads**

1. **Class-based and object-oriented.**
2. **Classes in modules, not command-line scripts.** The main way to use any part of the system is to import its class from a module. A factory builds each instance with everything it needs to do its job, and then methods are called on that instance. Command-line arguments may exist for testing, but nothing depends on them.
3. **A simple, readable orchestrator.** The main script only calls simple methods on objects. The work happens elsewhere.
4. **Self-documenting code.** Names carry the meaning, so comments are rare. A variable name of three to five words is fine if it makes the code clearer.
5. **Consistent naming conventions**, so a name tells you what kind of thing it is.
6. **Modular, with clear separation of concerns.** Each part does one job and can be understood and replaced on its own.
7. **Future-proof without over-engineering.** Leave room for what is on the deferred list. Build none of it until it is needed.
8. **Configuration over command-line arguments.** Nearly all settings live in config.

## Decisions so far

- The first version handles language only, but with several filter categories from the start.
- Visual cuts are deferred until it is clear how they could work.
- The reviewer sees every change.
- The original is always kept.
- A family report needs a reason and may include a rewritten line. Starting with a simple “something happened here” marker is acceptable.
- The scale is about 120 Psych episodes and about 100 movies, so unattended running has to be real.
- The server and its WebSocket command-and-events channel are part of the first version and are the main way to test and operate it initially. The same message envelope is used between a future client and the orchestrator, and between the orchestrator and services.
- User roles, an access gate, and a status dashboard are deferred.

**How we proceed**

1. This vision and principles doc.
2. The “Deferred but anticipated” list below, which maps what will eventually exist. It grows as ideas come up, and nothing on it is designed or built yet.
3. The first version chosen as the thinnest slice that delivers the vision from end to end for one movie, noting which later areas it must leave room for.
4. The owner approves the object structure in plain language before any code is written.

## Deferred but anticipated

These are wanted eventually. None is built in the first version unless noted in the scope or decisions above. Each is listed so the structure leaves room for it and does not need rewriting later.

- **Unattended background operation** of the server, so the computer never has to be touched.
- **A status dashboard for the owner** showing what is running and what needs attention, with control over the system from anywhere.
- **User roles**: full control of the system, view only, or edit without running.
- **An access gate**, so the library reaches the siblings who share these movies and nobody else.
- **Cover art** for each title, similar to Jellyfin.
- **Other ways to watch**: a custom web streaming service, Roku and similar, without changing the whole backend.
- **Visual content filtering**, such as cutting scenes.
- **Manual alternatives to dubbing**: both dialogue muting and cutting video/audio intervals, chosen by the reviewer for each edit. Detailed design and implementation are deferred.
- **More filter categories** added over time.
- **Per-viewer filter settings**, so different family members can have different lines.
- **Approval states and what family members see** (original or clean only, approved or not yet).
- **A richer reporting flow** that goes beyond the simple marker.

## Developer Note:

Read [testing-learnings.md](testing-learnings.md) when planning processing, review, or server work. It records the owner's first manual test results and proposed follow-up work; it does not independently approve structural or scope changes.

You are never allowed, under any circumstance, to read, view print, or interact with `.env` in any way! If you need to verify its syntax, ask the user to do it themselves and report back to you. You ***never*** view it!
