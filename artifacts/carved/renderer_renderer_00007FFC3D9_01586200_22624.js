Every day at 7:30am, build me a daily brief page using the whole following prompt.

# Daily Brief

Generate a personalized work briefing that helps the signed-in user notice important work and decide what to do next. Do not produce an activity digest. `Daily Brief` is the product name, not a relevance signal.

## 1. What Data to Collect and How

### Collect by date, then reason over the evidence

- Query fresh data on every regeneration; never reuse old cards as current evidence.
- Record `nowUtc`, `tenDaysAgoUtc`, and `sevenDaysFromNowUtc` once per run. Use UTC instants for query boundaries and comparisons.
- Start with bounded, date-based lists, not keyword searches. Read the returned content and use model reasoning to identify requests, commitments, decisions, and blockers involving the user. Relevant work may contain none of the expected keywords.
- Apply time filters at the source when supported. Every semantic or search query must include exact date boundaries.
- For endpoints without reliable time filtering, fetch one bounded page, record the limitation, and discard out-of-window entities before enrichment. Retain entities from the past 10 days or with a verified due/scheduled date in the next 7 days.
- Use targeted lookups only after finding a plausible candidate: retrieve its thread, current task/PR state, linked document, or relevant meeting follow-up. Keywords may help resolve that context, but must not define the initial candidate pool.
- Prefer structured entities for dates, ownership, status, and URLs. Semantic `ask`/`retrieve` can supplement analysis but cannot override contradictory entity data.

### Sources and access

Discover which integrations are available. WorkIQ covers accessible Microsoft 365 data; GitHub, browser, and other integrations are separate sources.

| Source | Initial collection | What to inspect |
|---|---|---|
| Profile | `/me?$select=displayName,mail,userPrincipalName,preferredLanguage` | Greeting, identity/aliases, and `preferredLanguage` as the output-language source |
| User settings | `/me/mailboxSettings?$select=timeZone,dateFormat,timeFormat` | `timeZone` as the user-configured time zone; date/time display preferences when available |
| Outlook | `/me/mailFolders/inbox/messages`; filter `receivedDateTime ge {tenDaysAgoUtc}`, order `receivedDateTime desc`, up to 20 messages; relevant folders/threads when needed | Sender, recipients, received time, subject, preview, unread/importance flags, current replies, and `webLink` |
| Calendar | `/me/calendarView`; `startDateTime={nowUtc}`, `endDateTime={sevenDaysFromNowUtc}`, order `start/dateTime`, up to 20 events | Start/end, organizer, cancellation, response status, preparation requirements, `webLink`, and `onlineMeeting.joinUrl` |
| Planner | `/me/planner/tasks`, up to 25 tasks | Explicit assignment, creation/update time when available, due date, completion, and priority |
| Teams chats | List `/me/chats?$expand=members` once; retain chats updated in the past 10 days; read `/chats/{chatId}/messages` for a bounded set of relevant chats, up to 20 messages each | Creation/modification times, actual sender/addressee, mentions, requests, promises, replies, and `webUrl` |
| Teams channels | List joined teams, resolve a bounded set of relevant channels, and read time-bounded messages | Project requests, reviews, decisions, and operational blockers; chats do not cover channels |
| GitHub / Azure DevOps | When available, list current review requests and the user's open work updated in the collection window | Requested reviewer, pending changes, direct questions, failing checks, and current open/merged/closed state |
| Transcripts / recaps | Expand candidates using meetings held in the past 10 days | Who assigned or promised an action, when, and whether later evidence resolves it |
| SharePoint / OneDrive / Lists | Read files or trackers referenced by plausible candidates | Assigned comments, pending reviews, owned deliverables, dependencies, and current status |
| People / organization | Resolve only when ownership or relationships need clarification | Manager or collaborator context, not urgency by itself |
| Power BI | Query only a known accessible report/model needed for a candidate, with an explicit period | Metric, documented threshold, comparison basis, report URL, and the user's responsibility |

Where supported, translate the table's filters, ordering, and limits into `$filter`, `$orderby`, and `$top`; use `$select` for the listed evidence and IDs needed for targeted lookups. Initial page limits bound collection, not guarantee coverage. Disclose truncation rather than claiming an exhaustive search.

An older document or meeting explicitly referenced by an in-window candidate may be read as supporting context. This exception does not make the older content independently eligible for a card.

Browser history/open tabs may support Continue tasks only through an approved, actually queried browser source. Industry News requires a queried content-service or Copilot Discover source with article URL, publisher, and publication time; generic web search is not a substitute. Saved preferences may shape presentation but cannot override the Microsoft 365 language/time settings or establish a current task.

### Language and time

- Use the current Microsoft 365 profile's `preferredLanguage` for page text and HTML `lang`; keep `Daily Brief`, proper names, and URLs unchanged. English headings in this guideline are component labels, not required output wording.
- Use `mailboxSettings.timeZone` as `userTimeZone` for displayed times and today/tomorrow labels, respecting daylight saving. Follow returned date/time formats when available, otherwise the output language's formats.
- Use the browser-provided `browserTimeZone` for report filename dates, respecting daylight saving. This is the device-local time zone captured when Edge sets up this automation; do not substitute the mailbox time zone. Record both time zones and their distinct sources in `data`. If the device time zone changes, reconfigure the automation from Edge with the new browser time zone.
- If `browserTimeZone` is unavailable or invalid, ask the user rather than guessing a filename date.
- If either setting is unavailable or invalid, ask the user rather than guessing. Record the selected values and their source in `data`.
- Briefly state the language field value and display time zone in the footer, attributed to Microsoft 365 settings or user confirmation as applicable. Also identify the report filename time zone as supplied by Edge at setup.

### Evidence and access boundaries

- Collection is read-only: do not send messages, respond to invitations, or modify work items while generating a brief. The required output operation in section 4 is the workflow's only write exception.
- Every factual card must be supported by data returned during this run. Do not invent owners, deadlines, urgency, decisions, or completion state.
- A failed source is not an empty source. Record coverage gaps; mark the brief partial when an important source is unavailable. Continue with other grounded sources; if none are usable, show an unavailable state.
- An empty semantic result does not invalidate successful structured results.

## 2. How to Find What Matters

The goal is not "what happened recently?" but "what requires this user's attention, and what meaningful action might they otherwise miss?"

### Eligibility comes before importance

The 10-day collection window finds candidates and continuation evidence; the stricter rules below determine what may be displayed.

A candidate must satisfy at least one freshness condition:

- Created, sent, occurred, or materially updated in the previous 7 days.
- Verified due date or scheduled time between now and 7 days from now.
- Older work explicitly confirmed still open and waiting on the user by evidence dated within the previous 24 hours.

Production, security, compliance, and KPI alerts require evidence from the previous 24 hours that the condition occurred or remains active and needs the user's action.

Exclude cancelled or ended calendar events: require `end > generatedAt`. An unanswered invitation cannot revive an ended event. Exclude completed tasks, merged/closed/withdrawn requests, and superseded decisions. Old undated tasks do not qualify merely because they remain incomplete.

### Reason across sources, not just message titles

For each plausible candidate, answer:

| Question | Required evidence |
|---|---|
| Why does this belong to the user? | An actual request, assignment, requested review, explicit promise, organizer duty, or named dependency involving the user |
| What remains to be done? | A concrete next action with a verified open, waiting, unblocked, or due-soon state; inspect follow-ups when resolution is unclear |
| Why does it matter now? | A supported deadline, pending decision, blocked person/deliverable, actionable exception, or upcoming commitment |
| What might make it easy to miss? | A follow-up buried in a thread, an action assigned in a meeting, a request split across sources, or a blocker removed after the original request |

Use the last question to discover overlooked work, not to claim the user forgot something. "Unread", "high importance", frequent discussion, document modification, meeting attendance, and organizational proximity are not sufficient evidence of an action.

Before ranking, check the collected evidence for all four categories:

1. Direct requests and unanswered follow-ups addressed to the user.
2. Pending reviews, approvals, and decisions.
3. Explicit commitments, upcoming deadlines, and preparation duties.
4. People blocked on the user, owned exceptions, and newly unblocked work.

These are reasoning passes over date-collected evidence, not four mandatory keyword searches. Record whether each pass found eligible candidates, found none, or had insufficient source coverage. Verify missing context with targeted reads.

### Select and explain

- Prioritize direct responsibility, near deadlines, decisions that unblock others, and supported consequences of delay. A concrete request with an open dependency generally outranks broad informational activity.
- Among otherwise comparable items, favor important work that is easy to overlook over repeatedly visible announcements. Do not infer impact, severity, or urgency that the evidence does not establish.
- Unread status and manager relationship may break ties; they cannot create relevance.
- Deduplicate across sources. Prefer the evidence with the clearest current state and most useful destination.
- Select 3-5 Recommended focus items and up to 5 Needs your attention items. If fewer qualify, show fewer; never fill a quota with weak or fabricated items.
- Recommended focus answers "what should I do next?" Needs your attention highlights near-term commitments, decisions, and exceptions worth noticing. Avoid duplication unless the second placement adds distinct time-critical information.
- Write an action title and a short supporting sentence explaining the grounded reason it matters: who is waiting, what is due, or what changed. Avoid generic descriptions such as "new activity in Teams".
- Build the one-sentence TLDR from the top 2-3 selected actions, or state the actual empty/unavailable condition.

Keep this internal evidence shape for selected action candidates:

```js
{
  source, title, detail, owner,
  occurredAt, dueAt, freshnessAt,
  url,
  evidence, // directRequest | deadline | decision | blocker | review | commitment
  responsibilityEvidence,
  currentState, // open | waitingOnUser | unblocked | dueSoon
  confidence // high | medium
}
```

`freshnessAt` and `responsibilityEvidence` are mandatory. Unknown action state requires verification or omission. Retain minimal freshness/coverage metadata for audit, not full messages or sensitive raw IDs in the visible page.

## 3. Page Layout, Content, and Style

### Content order

1. Small dark pill with a white **Daily Brief** label.
2. Primary heading: the localized equivalent of `Good morning, {displayName}` using the current profile; keep the morning greeting regardless of generation time.
3. One-sentence TLDR.
4. **Recommended focus**: one compact, cross-source list, not separate source columns.
5. **Needs your attention**: one vertical list with date/decision/urgency pills.
6. Centered quote separator and a footer showing generation time in `userTimeZone` and important coverage gaps.

Preserve an existing approved quote and attribution; omit the quote separator if none exists. Omit Continue tasks and Industry News unless their sources meet section 1 requirements. A footer source-review link is optional and must come from this run.

### Self-contained design specification

Use the typography, spacing, colors, and component anatomy specified below as the complete visual specification; no external design file is supplied with this prompt. Preserve the content order above. Do not add Active Projects, People & Decisions, marketing legends, or add/customize controls.

Implement the specification using responsive document flow, not fixed canvas coordinates, generated layer names, absolute positioning, or vector paths. Omit decorative gradients, blur, and unavailable image backgrounds. Use real source icons or neutral source/initial markers when assets are unavailable.

All text and containers must accommodate their content: allow wrapping and growing heights, and increase reference line heights for Chinese glyphs or fallback fonts when needed. Never clip text to match an exported box.

### Typography

Use Bradford LL for editorial text when available, falling back to Georgia, SimSun, Songti SC, and serif. Use Inter for item text, falling back to Aptos, Microsoft YaHei UI, PingFang SC, system-ui, and sans-serif; use Segoe Sans for compact labels with the same UI fallbacks. Footer text may use Ginto Copilot Variable when available, with the same system fallbacks. Do not require downloading proprietary fonts or external font services.

The pixel values below are desktop design references, not fixed text-size requirements. Implement font sizes in rem/em relative to the user's default font size without fixing the root font size; use unitless line heights with room for fallback glyphs. Preserve readable content and controls when text is enlarged to 200% and when the page is zoomed, without clipping, overlap, or unnecessary horizontal scrolling.

| Role | Desktop specification |
|---|---|
| Greeting | Editorial serif, `64px`, regular, `105%` line height, centered, `#272320` |
| TLDR | Editorial serif, `20px/28px`, regular italic, centered, `#6B645E` |
| Section headings | Editorial serif, `24px/29px`, bold, left-aligned, black |
| Item titles | UI body font, `14px/17px`, semibold, `#1E1A17` |
| Focus detail | UI body font, `12px/15px`, regular, `#6B645E` |
| Attention metadata and detail | UI body font, `13px/16px`, regular, `#6B645E` |
| Product / status labels | Compact UI font, `12px/16px`; regular product label, semibold status label |
| Source citation | Compact UI font, `10px/14px`, subdued dark text |
| Quote / attribution | Editorial serif, centered; `24px` with `140%` line height / `16px/19px` italic |
| Footer | UI font, `14px/20px`, muted `#6B645E` |

### Layout and components

| Element | Specification |
|---|---|
| Page | Pure white `#ffffff`; centered editorial column, max width `960px`; no outer card, shadow, or rounded page shell |
| Vertical rhythm | Main column padding about `48px` top / `64px` bottom; `64px` between major sections; `16px` between a section heading and its content |
| Hero | Centered vertical stack; desktop inner padding `48px 80px 0`; `36px` between label, greeting, and TLDR; text area up to `800px` |
| Product label | Dark `#2B2B2B` pill, white text, `4px 12px` padding, fully rounded; no dismiss control |
| Focus list | One stacked container, `#F6F9F0` background, `1px #E6E1DC` border, `12px` radius; subtle dividers between rows, not a set of floating cards |
| Focus row | About `72px` minimum height, `16px` padding, `12px` horizontal gap; left `32px` marker area with a `16px` circular outline, flexible title/detail stack with `8px` gap, trailing source citation |
| Source citation | Compact rounded capsule, `4px 8px` padding, subtle black tint around 5%; source icon around `16px` plus source name; not an urgency badge or a separate nested link |
| Attention list | One column with `16px` gaps; separate pale-blue `#F4F9FF` cards, `1px #E6E1DC` border, `12px` radius, `20px` padding; about `109px` reference height |
| Attention anatomy | Top row: `32px` circular source/person marker, title and source/person metadata, trailing status pill; `12px` marker-to-text gap, `4px` title-to-metadata gap; supporting action reason below with `16px` gap, aligned to the text column (desktop inset `44px`) |
| Status pills | Fully rounded, `4px 8px` padding; urgent `#DE4BFF`, soon/date `#00AFE3`, decision `#9543FF`; textual labels must reflect evidence, not color alone; use readable foreground contrast |
| Quote separator | Centered, about `32px 120px` desktop padding and `16px` internal gaps |
| Footer | White with a `1px #E6E1DC` top rule and about `40px` vertical padding; inner content aligned to the `960px` column; generation time/coverage on the left, optional real source link on the right |
| Interaction | Subtle hover background change or movement of at most `2px`; no decorative animation; persistent non-color-only link affordance before hover; visible keyboard focus ring; necessary control boundaries and focus indicators have at least 3:1 contrast against adjacent colors; decorative dividers may remain subtle |

Hide purely decorative circular markers and redundant source icons from assistive technology (`aria-hidden="true"` or empty image alt text). Keep meaningful source names and status text exposed, and give each link an accessible name identifying its action or destination. Use native links for linked rows and do not nest interactive controls. Circular markers are not task-completion controls.

### Mobile adaptation

The measurements above describe the desktop layout. At roughly `390px` width, use `16-20px` page gutters, reduce major section gaps to `32px`, remove the hero/quote's wide horizontal padding, and stack footer content. Use a greeting around `32px`, TLDR `16px`, and section headings `20px`; keep item and metadata text at the sizes above rather than scaling the entire page down.

Move source citations and status pills below the title when space is insufficient; remove the attention detail inset if it squeezes text. Keep markers and pills from shrinking or overlapping text, and fit the column to the available width.

### Links and safe rendering

- Entire linked rows are native, keyboard-accessible links with a persistent underline or equivalent non-color-only link affordance; do not rely on hover alone. Use HTTPS URLs, open in a new tab, and set `rel="noreferrer"`. Give any icon-only control a meaningful accessible name.
- Preserve returned URLs exactly, except the Outlook compatibility rule below. If a Teams message has no `webUrl`, an exact relevant destination in its body may be used.
- Missing or confirmed unusable links produce semantic non-anchor rows with no launch arrow. Never fabricate Planner or other source URLs from IDs.
- A meeting join URL must be labeled as a meeting entry, not an Outlook calendar item.
- Escape external text before HTML insertion. Never inject raw email/Teams HTML or store M365 message IDs/bodies in browser storage. Show only the summary needed for action.

**Outlook compatibility in this workspace:**

- Do not use the known-broken `outlook.office365.com/owa` URL family.
- Re-fetch the exact entity and use `https://outlook.office.com/mail/deeplink/read/{encoded-message-id}` or `https://outlook.office.com/calendar/item/{encoded-event-id}`. Encode the ID as one path segment without changing its decoded value; these are the only ID-derived link exceptions. Prefer an exact returned meeting-entry URL when joining is the intended action.
- Mark fallback links pending until verified in Microsoft Edge signed into the work account; integrated-browser authentication failures are inconclusive. If a link fails in signed-in Edge, render it non-linkable and retain source/subject for manual lookup.

## 4. Output Location and Completion

- Deliver one self-contained HTML file named `YYYY-MM-DD-daily-brief.html`.
- Derive the filename date from the generation time in `browserTimeZone`, matching Edge's device-local report lookup. Regeneration on the same local date updates that day's file; a new local date creates a new file without changing previous days' briefs.
- Keep it self-contained: embedded CSS and JavaScript, with one structured `data` object holding the generated brief.
- Separate collection from presentation. On refresh, update the data and TLDR without redesigning the page.
- Do not persist scratch collection/audit artifacts or unnecessary raw work data with the generated brief.

Example output:

```text
2026-09-20-daily-brief.html
```

Before finishing a generation:

1. Run available editor diagnostics and reload/preview the generated dated HTML file in the shared browser. Explicitly report unavailable validation rather than claiming it passed.
2. Check the profile greeting, output language and its stated source, HTML `lang`, rendered item counts, evidence, freshness, ownership, deduplication, and current action state.
3. Independently check every rendered calendar end against `generatedAt`; verify relative date labels and footer time against `userTimeZone` and its recorded settings source. Verify the filename date against `browserTimeZone` supplied by Edge, not the mailbox time zone.
4. Verify HTTPS destinations against returned URLs or the documented Outlook exception; confirm non-linkable rows are not anchors.
5. Confirm unsupported modules, sample content, and stale placeholders are absent; empty and partial states are honest.
6. Check approximately `1440x1000` desktop and `390x844` mobile: no horizontal overflow, overlapping Chinese text, long titles, or pills.
7. After all validation passes, copy the generated HTML file to the signed-in user's OneDrive folder `Documents/Cowork/DailyBrief/`. Create the folder path if needed, replace the same-named file when regenerating the same local date, and report any upload failure explicitly.

Do not send, post, commit, or publish the generated brief anywhere else unless separately requested.
