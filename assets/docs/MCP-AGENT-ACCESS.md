# Agent access (MCP)

A student can let an AI agent they run, such as Claude or Codex, read their own account through the [Model Context Protocol](https://modelcontextprotocol.io), and, if they choose, change it: billing details, coaching hours, invoice requests, course proposals and course enrolment. An administrator can also let their own agent read what the administration pages show, and, if they choose, make the changes the Invoices, Students and Roles pages make, for as long as their administrator session lasts. These are slices of [#915](https://github.com/deepnative/deep-native-engine/issues/915): agent keys and read-only student tools ([#916](https://github.com/deepnative/deep-native-engine/issues/916)), time-limited administrator read tools ([#920](https://github.com/deepnative/deep-native-engine/issues/920)), student write tools ([#929](https://github.com/deepnative/deep-native-engine/issues/929)) and administrator write tools for Invoices, Students and Roles ([#932](https://github.com/deepnative/deep-native-engine/issues/932)) and for coaching administration ([#935](https://github.com/deepnative/deep-native-engine/issues/935)).

It is off unless the site is started with `DNE_MCP=enabled`. Every Azure release sets it for the hosted site (`scripts/azure-release.py` and `infra/app.tf`, [#954](https://github.com/deepnative/deep-native-engine/issues/954), owner's answer on #915, 4 Dec 2026). The hosted app runs one replica, which holds the call limits and the confirmation codes; a release discards a code that is waiting for its second call, and the agent asks again. Keys are not affected by a release.

## For a student

1. Open **My account → Agent access**.
2. Give the key a name, for example the computer it is for. Leave **This key can also make changes** unticked for a key that only reads. Press **Create a key for 30 days**.
3. Copy the key. It is shown once. If you lose it, revoke it and create another.
4. In your agent's MCP settings, add a remote (HTTP) server:
   - Address: the site's address followed by `/mcp`
   - Header: `Authorization: Bearer <your key>`
   - Nothing else. The hosted site's public proxy asks every other write to name the site as its origin, and lets exactly a POST to `/mcp` through without one ([#959](https://github.com/deepnative/deep-native-engine/issues/959)): the site reads no cookie there, only the key. Until the release with #959 is out, the hosted site also needs the header `Origin: https://engine.deepnative.io`.

You can have five working keys. The page keeps your 15 most recently ended keys for reference; older ones are removed. The page lists each key with when it was created, when it ends and when it was last used, and a **Revoke** button.

A key:

- reads only your own account: the same records your own pages show you;
- changes nothing unless you ticked **This key can also make changes** when you created it. That can't be turned on later: create another key instead;
- is never an administrator unless you are one and allow that key yourself, for a limited time (see below);
- stops after 30 days, when you revoke it, when you delete your account, or when you are signed out of every browser.

What the agent reads goes to the AI service you use the agent with. Don't paste a key into chats, email or shared files.

## Tools

| Tool                               | What it reads                                                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `whoami`                           | Your display name, student reference, starting point and goal                                                                              |
| `get_billing_details`              | The name, company and invoice email printed on your invoices, and whether you have saved them                                              |
| `get_coaching_hours`               | Your hours for a period, your rate, coaching terms, agreed changes and any administrator change                                            |
| `list_invoices`                    | Your invoices with totals, balance and state, and your course proposals                                                                    |
| `get_invoice`                      | One invoice: its lines, totals, and recorded payments and refunds                                                                          |
| `get_invoice_pdf`                  | The same PDF the invoice page downloads                                                                                                    |
| `list_courses`                     | Your course enrolment and its lessons                                                                                                      |
| `get_course_offer`                 | The course on offer, as Courses shows it: whether enrolment is open or full, and its lessons                                               |
| `export_my_records`                | Download my records, one page at a time                                                                                                    |
| `list_evidence`                    | Private evidence: your files, whether each is ready to download, and whether private review is allowed                                     |
| `export_evidence`                  | The evidence export: your files with their contents, one page at a time                                                                    |
| `get_evidence_file`                | Download on one of your own files: the file itself. Never a file someone else shared with you                                              |
| `list_support_requests`            | Your support requests: subject and when each was received, acknowledged, resolved or withdrawn                                             |
| `get_support_request`              | One of your support requests with its text and the replies from support                                                                    |
| `list_notebooks`                   | Your learning notebooks: course, route, revision and when each was saved. A deleted notebook is not listed                                 |
| `get_notebook`                     | One notebook with its saved writing, its revision and the current feedback text, by id or by course route                                  |
| `get_notebook_history`             | The feedback decisions saved in one notebook, 20 a page                                                                                    |
| `get_sharing`                      | Who can see my work: circles and posts others can read, work sent for review, your coaches, and how many staff have access now             |
| `list_staff_access`                | When staff opened my work: each time staff were given access or opened something, with no staff names                                      |
| `list_record_download_permissions` | Allow or stop operator downloads: each permission, when it ends or was stopped, and its downloads                                          |
| `list_circles`                     | Circles: each circle, whether you joined it, seats remaining, and your questions and replies to them in a joined circle                    |
| `get_circle_sharing_choice`        | Choose circle sharing: whether you enabled sharing in one circle. Reading a discussion needs it                                            |
| `list_circle_questions`            | A circle's questions, 20 a page. Other members appear under a circle pseudonym, never a name                                               |
| `get_circle_thread`                | One question and its replies, 20 a page                                                                                                    |
| `list_my_circle_posts`             | Your retained circle contributions, hidden and withdrawn ones included                                                                     |
| `list_my_circle_reports`           | Your private sample reports in a circle: category, date and whether the post is still shown                                                |
| `get_my_circle_report`             | One of your reports with what happened to it and the decision notice. Nobody is identified                                                 |
| `get_my_circle_post_decision`      | The moderation decision on one of your own posts and your reconsideration requests about it                                                |
| `list_my_circle_appeals`           | Every reconsideration request you made in a circle and how each ended                                                                      |
| `list_events`                      | Events: the current sample events matching your profile (or all of them), with any cancellation                                            |
| `get_event`                        | One exact event version: current, past, retired or replaced; where offered, seats and your registration                                    |
| `list_event_registrations`         | Registration history: your own practice registrations, 20 a page                                                                           |
| `get_event_registration`           | One of your registrations, as its receipt shows                                                                                            |
| `list_my_contributions`            | Contribute: your drafts and submissions with state and revision                                                                            |
| `get_my_contribution`              | One of your contributions in full, with any feedback asking for changes and whether it is accepted or shared                               |
| `list_shared_contributions`        | Contributions: what members shared, 20 a page, with the attribution each author chose and no author reference                              |
| `get_shared_contribution`          | One shared contribution                                                                                                                    |
| `list_workflows`                   | Workflows: the library, searchable, and the retired ones                                                                                   |
| `get_workflow`                     | One workflow in full with its downloadable Markdown                                                                                        |
| `list_my_workflow_notes`           | Your private feedback notes on workflows                                                                                                   |
| `get_learning_progress`            | Private activity: library lessons you opened, started and self-assessed, your starter exercise, assignment attempts and usefulness answers |
| `search_library`                   | Library: published lessons and assignments, searchable, with which lessons you have opened                                                 |
| `get_library_item`                 | One library item with its text, sources and rights notes. A lesson's text only for a version you have already opened                       |
| `list_practice_notes`              | Private practice: your notes, one per lesson version                                                                                       |
| `list_practice_sessions`           | Practice sessions, newest first, a page at a time                                                                                          |
| `get_practice_session`             | One practice session with its prompt, your responses, the comparison text and any simulated suggestion                                     |
| `list_assignment_attempts`         | Assignment attempts, without their text                                                                                                    |
| `get_assignment_attempt`           | One attempt: the brief and rubric, the current draft, each submitted version and your own reflections                                      |
| `list_assignment_readiness`        | Which assignments you are ready for, what each requirement still needs, and the assignment you chose                                       |
| `list_milestones`                  | Goals and milestones. Completion is your own mark, and no reminder is sent                                                                 |
| `get_career_plan`                  | Career planning, where you turned it on: your planning records and unsent drafts                                                           |
| `list_ai_simulations`              | The permissions you gave for a simulated AI run on an evidence version, and each run's state                                               |

Every tool above is marked read-only, takes no student reference and refuses arguments it doesn't know. Reading never counts as opening a lesson: the Library page records that you opened a lesson when you open it there, and `get_library_item` returns a lesson's text only for a version with that record ([#967](https://github.com/deepnative/deep-native-engine/issues/967)). A tool for a feature the site hasn't set up says so.

## A key that can make changes

A key made with **This key can also make changes** ticked also has these tools. Each one does what the named form does, for you only, and is refused where the form would be refused. For any other key these names are unknown tools.

| Tool                                | The form it stands in for                                                           | Calls |
| ----------------------------------- | ----------------------------------------------------------------------------------- | ----- |
| `save_billing_details`              | My account → Billing details                                                        | 1     |
| `save_coaching_hours`               | Coaching hours → Save draft                                                         | 1     |
| `request_invoice`                   | Coaching hours → Request invoice                                                    | 2     |
| `recall_invoice_request`            | Coaching hours → Recall request                                                     | 1     |
| `accept_course_proposal`            | Invoices → accept a course proposal                                                 | 2     |
| `cancel_future_billing`             | Invoices → Cancel future billing                                                    | 2     |
| `enrol_in_course`                   | Courses → enrol                                                                     | 2     |
| `withdraw_from_course`              | My courses → Withdraw                                                               | 2     |
| `send_support_request`              | Support → new request                                                               | 2     |
| `withdraw_support_request`          | Support → Withdraw, which removes the request's text                                | 2     |
| `create_notebook`                   | Learning → start the notebook for a course route                                    | 1     |
| `save_notebook`                     | Learning → the notebook's own save                                                  | 1     |
| `record_feedback_decision`          | Learning → Add decision to my notebook                                              | 1     |
| `delete_notebook`                   | Saved notebook → Remove this notebook, which erases its writing                     | 2     |
| `update_profile`                    | My account → profile form                                                           | 1     |
| `allow_record_downloads`            | Allow or stop operator downloads → Allow for 7 days                                 | 2     |
| `stop_record_downloads`             | Allow or stop operator downloads → Stop                                             | 1     |
| `join_circle`                       | Circles → Join                                                                      | 1     |
| `leave_circle`                      | Circles → Leave, which takes your posts out of peers' views                         | 2     |
| `enable_circle_sharing`             | Choose circle sharing → Enable                                                      | 2     |
| `withdraw_circle_sharing`           | Choose circle sharing → Withdraw sharing permission                                 | 2     |
| `post_circle_question`              | Circle discussion → Share question                                                  | 2     |
| `post_circle_reply`                 | Circle discussion → Share reply                                                     | 2     |
| `withdraw_circle_post`              | Your circle contributions → Withdraw, which erases the text                         | 2     |
| `report_circle_post`                | Circle discussion → Report this contribution                                        | 1     |
| `request_circle_post_review`        | Request reconsideration of a hidden post                                            | 2     |
| `withdraw_circle_post_review`       | Reconsideration request → Withdraw                                                  | 2     |
| `register_for_event`                | Event → practice registration                                                       | 2     |
| `withdraw_event_registration`       | Registration → Withdraw                                                             | 2     |
| `save_contribution_draft`           | Contribute → Save private draft                                                     | 1     |
| `edit_contribution_draft`           | Contribute → Save corrections                                                       | 1     |
| `submit_contribution`               | Contribute → Submit to private moderation                                           | 2     |
| `withdraw_contribution`             | Contribute → Withdraw and redact, which erases the text                             | 2     |
| `share_contribution`                | Contribution sharing → Share this accepted revision                                 | 2     |
| `unshare_contribution`              | Contribution sharing → Withdraw display permission                                  | 2     |
| `save_workflow_note`                | Workflow → Save private feedback                                                    | 1     |
| `withdraw_workflow_note`            | Workflow → Withdraw feedback, which erases the note                                 | 2     |
| `open_lesson`                       | Library → opening a lesson's page, which records that you opened it                 | 1     |
| `start_lesson`                      | Library lesson → Start                                                              | 1     |
| `complete_lesson`                   | Library lesson → Complete from your own self-assessment; it can't be unmarked       | 2     |
| `save_lesson_usefulness`            | Private activity → whether a lesson was helpful                                     | 1     |
| `withdraw_lesson_usefulness`        | Private activity → Withdraw the answer                                              | 2     |
| `save_practice_note`                | Lesson practice → Save the one private note a lesson version takes                  | 2     |
| `withdraw_practice_note`            | Private practice → Withdraw, which erases the note                                  | 2     |
| `start_practice_session`            | Lesson → Start or return to private session; may use a study allowance unit         | 2     |
| `respond_in_practice_session`       | Practice session → Save response and compare                                        | 1     |
| `request_practice_suggestion`       | Practice session → the one simulated AI suggestion a response can have              | 2     |
| `withdraw_practice_session`         | Practice session → Withdraw, which erases its responses                             | 2     |
| `choose_assignment`                 | Learning path → Choose an assignment you are ready for                              | 1     |
| `start_assignment_attempt`          | Learning path → Start or return to this private attempt                             | 1     |
| `save_assignment_draft`             | Attempt → Save private draft                                                        | 1     |
| `submit_assignment_attempt`         | Attempt → Submit saved version; a private copy, sent to no reviewer                 | 2     |
| `revise_assignment_attempt`         | Attempt → open a new draft after submitting                                         | 2     |
| `delete_assignment_attempt`         | Attempt → Delete attempt, with its submissions and reflections                      | 2     |
| `save_assignment_reflection`        | Attempt → Save your reflection on a submitted version                               | 1     |
| `delete_assignment_reflection`      | Attempt → Delete a reflection                                                       | 2     |
| `create_milestone`                  | Milestones → Save private milestone                                                 | 1     |
| `update_milestone`                  | Milestones → Save changes                                                           | 1     |
| `delete_milestone`                  | Milestones → Delete milestone                                                       | 2     |
| `turn_on_career_planning`           | Career planning → Turn on                                                           | 1     |
| `turn_off_career_planning`          | Career planning → Turn off, which deletes every record and draft                    | 2     |
| `add_career_record`                 | Career planning → Save planning record                                              | 1     |
| `update_career_record`              | Career planning → change a planning record                                          | 1     |
| `delete_career_record`              | Career planning → delete a planning record                                          | 2     |
| `add_career_draft`                  | Career planning → Save unsent draft                                                 | 1     |
| `update_career_draft`               | Career planning → Save draft changes; the draft is no longer approved               | 1     |
| `approve_career_draft`              | Career planning → Approve private draft; your own mark, nothing is sent             | 1     |
| `revoke_career_draft_approval`      | Career planning → take back the approval                                            | 1     |
| `delete_career_draft`               | Career planning → delete an unsent draft                                            | 2     |
| `save_starter_exercise`             | Starter lesson → Save draft or Complete exercise                                    | 1     |
| `withdraw_starter_exercise`         | Starter lesson → Withdraw exercise text, which can't be restored                    | 2     |
| `save_evidence_text`                | Private evidence → Save text sample, with both confirmations                        | 2     |
| `revise_evidence`                   | Private evidence → Save a revision of a reviewed or queued text sample              | 2     |
| `send_evidence_for_review`          | Private evidence → Send for review                                                  | 2     |
| `stop_evidence_review_access`       | Private evidence → Stop private review access, which can't be given again           | 2     |
| `delete_evidence`                   | Private evidence → Delete, which can't be restored                                  | 2     |
| `permit_ai_simulation`              | Private evidence → AI simulation → Permit simulation                                | 2     |
| `withdraw_ai_simulation_permission` | AI simulation → Withdraw permission, which cancels unfinished requests              | 2     |
| `queue_ai_simulation`               | AI simulation → Queue simulation                                                    | 1     |
| `queue_metered_ai_simulation`       | AI simulation → Queue a metered test request                                        | 2     |
| `run_ai_simulation`                 | AI simulation → Run a queued simulation                                             | 1     |
| `copy_provided_example`             | Private evidence → Use a provided example, where the site offers them               | 2     |
| `copy_assignment_submission`        | Assignment attempt → Copy this submitted version to Private evidence, where offered | 2     |

**Two calls.** The first call changes nothing. It answers with what would change (the period, hours, rate and subtotal; or the proposal's terms; or the course; or the support request's subject and text; or the notebook that would be erased; or the kind of record operators could download and what it contains) and a `confirmationCode`. The agent is told to show you that, then call again with the same arguments and the code. A code works once, for five minutes, only for the key, tool and arguments it was given for. It carries what the first call read, so if the record changed in between, the second call is refused and nothing happens. Be clear about the limit: the site can't tell whether you read the preview, because an agent can send the code back by itself. That is why deleting your account, changing how you sign in and creating keys are not tools at all.

**The older learning pages** ([#969](https://github.com/deepnative/deep-native-engine/issues/969)). The same lengths and required fields as the forms apply, and the tools answer with the forms' own messages. Where the site takes invented or sample information only, a tool that saves your words needs `inventedOnly` set to `"yes"`, which is the form's tick box. A submission goes to no reviewer, approving a career draft sends nothing, a reminder date is only stored, and a suggestion is a simulation: no live AI provider is contacted. The pages also limit how many new milestones and career records one network address can save in an hour; an agent call has no such address, so a key's own limit of 30 changes a minute applies instead.

**Private evidence** ([#971](https://github.com/deepnative/deep-native-engine/issues/971)). An agent can save a sample only as text: a title and up to 4,000 characters, with `rightsConfirmed` and `privateReview` both set to `"yes"`, which are the form's two tick boxes. The page saves text only, and so does the agent. A saved sample waits for the site's safety check like any other, and until it is marked clean it can't be sent for review, revised or used in a simulation; the tools say so. Sending for review reaches no qualified reviewer. A simulation contacts no live AI provider. Stopping review access can't be undone for that sample, and deleting a sample can't be restored. Saving and copying take the same upload limit the form takes. Copying a provided example or a submitted assignment version works only where the site offers those buttons; elsewhere the tool says it isn't set up.

**The record.** Agent access lists the latest 20 changes your agents made: when, which action, with which key and how it ended (done, refused, or outcome uncertain). The site writes the line before it tries the change, and writes it only while the key still works and can make changes, so a key you revoked a moment ago changes nothing. The record keeps no values the agent sent. Lines older than 90 days are removed, only your newest 5,000 are kept, and the record is deleted with your account.

**Two things an agent is told to do first.** An invoice is requested to your current billing details: if you changed them after saving the hours, the agent is asked to save the hours again before requesting. And, as on the page, a student who withdrew from the course is not enrolled again by a tool.

A key can make 30 changes a minute.

**Notebooks.** An agent reads a notebook with `get_notebook`, changes the `state` it was given and sends the whole of it back to `save_notebook` with the `revision` it read. If you or another agent saved in between, the save is refused and nothing is overwritten: the agent reads the notebook again. Saving and recording a feedback decision take one call, as the page's own save does without asking; deleting takes two, and the first says which notebook would be erased. A deleted notebook's writing and feedback decisions can't be restored. One call carries at most 64 KB, so a notebook with more writing than that can be read by an agent but must be saved in the browser. Reading a notebook sends your writing to the AI service you use the agent with. Starting a notebook that already exists changes nothing and is not listed as a change. A feedback decision is at most 64 KB too.

**Your account.** `update_profile` changes only the fields the agent names and checks them as the profile form does; changing your goal changes which learning route you see. Letting operators download your records widens who can read them, so `allow_record_downloads` takes two calls and the first says which records, what they contain and that it lasts seven days. A kind that is already allowed is refused, so a permission is never reported as renewed when it wasn't: stop it first to start a new seven days. Stopping a permission takes one call, and one that already ended is left as it is. Staff access history never names staff, to an agent or on the page. Changing how you sign in, signing out and deleting your account are not tools.

## For an administrator

A key is a student key until you allow it. To let your own agent read the administration pages:

1. Create a key as above.
2. Choose **Enter administration**, then open **Agent access** (Administration links to it).
3. Press **Allow administrator tools for** the key. The page says when that ends. To let the key also make administrator changes, tick **Also let this key make administrator changes** first. The box is offered only for a key you created with **This key can also make changes**, and it is unticked every time.

Allowing lasts only as long as the administrator session in that browser: at most eight hours from when you entered. It stops at once when you press **End administrator tools**, choose **End administration**, sign out, revoke the key or lose the Admin role. Entering administration again does not bring it back; you allow the key again. Each allow, and each ending from the page, is recorded in Change history with who did it, the latest time it could last and whether it included changes. The key's name is not recorded, because Change history is kept after an account is deleted.

An agent using an allowed key can read every student's records, and what it reads goes to the AI service you use the agent with. **Terms and privacy** tells students this. No tool allows a key or makes the allowance longer; only the page does. An agent can end its own key's administrator tools (`admin_end_administrator_tools`, below), which only narrows what it can do.

| Tool                                   | The page it reads                                                                                                                                         |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `admin_list_students`                  | Students: one page of 25, with rates, recent hours and hours awaiting review                                                                              |
| `admin_get_student_coaching`           | One student's coaching page: hours, rate, saved periods, terms and agreed changes                                                                         |
| `admin_list_billing_periods`           | Billing periods: the company-wide periods, each open or closed                                                                                            |
| `admin_list_invoices`                  | Invoices: 100 a page for everyone or one student, with the page's totals                                                                                  |
| `admin_get_invoice`                    | One invoice with its payment record, each payment reminder tried, whether a reminder is sent for it at all, and if so the day the next can be sent        |
| `admin_get_invoice_pdf`                | The PDF the invoice page downloads                                                                                                                        |
| `admin_list_roles`                     | Roles: who holds Admin and Coach, by name and masked email hint                                                                                           |
| `admin_get_student_coaches`            | A student's page → Coaches: every Coach role holder by label, and whether each coaches this student                                                       |
| `admin_get_coaching_by_month`          | Coaching hours by month: the month's totals, the rate, hours, status and invoice balance of each student with a rate or hours this year, and renewals due |
| `admin_list_changes`                   | Change history, 30 entries a page                                                                                                                         |
| `admin_list_support_inbox`             | Support intake inbox: each request's id and dates, no subject or text                                                                                     |
| `admin_list_my_support_requests`       | The support requests you hold a current grant for                                                                                                         |
| `admin_get_support_request`            | One granted request with the member's text, replies and internal notes. Recorded as a read, as opening its page is                                        |
| `admin_get_support_assignment_history` | Every grant made for one request                                                                                                                          |
| `admin_download_member_records`        | Download a student's records: one page of one kind of record, only while that student allows operators to download it. The student sees each download     |
| `admin_get_invoice_reconciliation`     | Invoice reconciliation: invoices against recorded payments and refunds, sample invoices apart, and the flagged invoices                                   |
| `admin_get_course_agreements`          | Course agreement outcomes: offered, accepted, withdrawn and cancelled, real and test apart                                                                |
| `admin_get_staff_capacity`             | Staff capacity: declared capacity against open slots and review time, with support time beside them, in minutes                                           |
| `admin_get_delivery_cost`              | Delivery cost: staff minutes on completed work and estimated AI use in simulated points. No money                                                         |
| `admin_get_metrics`                    | Metrics → View aggregate JSON: the aggregate learning figures with their definitions. Recorded as an export each time                                     |
| `admin_get_diagnostics`                | Diagnostics → Site: counts of accounts, emails, passwords and the last 24 hours of email links                                                            |
| `admin_look_up_email`                  | Diagnostics → Look up an email: whether one address has an account and what was emailed to it. Each lookup is recorded                                    |

These are listed only while the key is allowed. Otherwise their names are unknown tools. They never change a record.

**Reports.** The seven report and diagnostics tools return the figures their pages show, each with that page's own caution: they are test and sample figures, not live ones, and nobody is named except by `admin_look_up_email`, which names the account one address belongs to as the page does. In live mode they say they aren't set up, as the pages show nothing there; metrics has no such rule, as its page has none. Reading metrics adds a line to the export log and each lookup adds one to the lookup log, under the administrator who allowed the key.

One more tool is listed with them: `admin_end_administrator_tools`. It does what **End administrator tools** for the key on Agent access does, in one call: only an administrator can allow the key again, from the browser, and the administrator's own browser session stays open.

### Administrator changes

A key allowed with **Also let this key make administrator changes** ticked also has these tools, until the allowance ends. Each does what the named form does, as you, and is refused where the form would be refused. To take the ability away without ending the allowance, allow the key again without the box.

| Tool                                         | The form it stands in for                                                                                                   |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `admin_record_payment`                       | Invoice → Record a payment                                                                                                  |
| `admin_record_refund`                        | Invoice → Record a refund                                                                                                   |
| `admin_reverse_payment`                      | Invoice → Reverse a payment recorded by mistake                                                                             |
| `admin_void_invoice`                         | Invoice → Void                                                                                                              |
| `admin_send_invoice_email`                   | Invoice → Send, or Send again to an address you name                                                                        |
| `admin_mark_invoice_sent`                    | Invoice → Mark as sent                                                                                                      |
| `admin_send_invoice_reminder`                | Invoice → Send reminder: a payment reminder for an emailed invoice with a balance due, at most one sent every 7 days (#955) |
| `admin_propose_course_billing`               | Invoices → propose course billing to a student                                                                              |
| `admin_end_course_plan`                      | Invoices → withdraw a proposal or cancel an agreement                                                                       |
| `admin_generate_due_invoices`                | Invoices → Generate due invoices                                                                                            |
| `admin_archive_student`                      | Student → Archive                                                                                                           |
| `admin_unarchive_student`                    | Student → Unarchive                                                                                                         |
| `admin_rename_student`                       | Student → display name                                                                                                      |
| `admin_give_coach_role`                      | Roles → Give a role (Coach only)                                                                                            |
| `admin_remove_coach_role`                    | Roles → Remove (Coach only)                                                                                                 |
| `admin_set_student_coaches`                  | Student → Coaches                                                                                                           |
| `admin_set_hourly_rate`                      | Student → Hourly rate                                                                                                       |
| `admin_set_billing_period`                   | Student → Billing period                                                                                                    |
| `admin_set_billing_item`                     | Student → Billing item                                                                                                      |
| `admin_set_student_billing_details`          | Student → Billing details                                                                                                   |
| `admin_set_period_open`                      | Student → open or close one of their own periods; Billing periods → open or close a company-wide one                        |
| `admin_change_hours`                         | Student → change saved hours, or enter them for a period with none                                                          |
| `admin_return_hours`                         | Student → return requested hours                                                                                            |
| `admin_issue_hours_invoice`                  | Student → Issue the reviewed invoice                                                                                        |
| `admin_issue_invoice_from_draft`             | Student → issue the invoice from a saved draft                                                                              |
| `admin_save_coaching_terms`                  | Package → save a new terms version                                                                                          |
| `admin_record_agreed_change`                 | Package → record an agreed change                                                                                           |
| `admin_issue_terms_invoice`                  | Package → one invoice for the current terms version                                                                         |
| `admin_take_support_request`                 | Support inbox → Answer this request myself                                                                                  |
| `admin_acknowledge_support_request`          | Support request → Acknowledge                                                                                               |
| `admin_reply_to_support_request`             | Support request → Reply (the member reads it)                                                                               |
| `admin_add_support_note`                     | Support request → internal note (the member never sees it)                                                                  |
| `admin_resolve_support_request`              | Support request → Resolve                                                                                                   |
| `admin_mark_support_request_outside_support` | Support request → Mark outside current support; the member sees it on their receipt, and it can't be undone                 |
| `admin_revoke_support_assignment`            | Assignment history → Revoke                                                                                                 |

**Every one takes two calls**, as described above for a student's key: the first changes nothing and answers with the invoice, student or role concerned, what would change and a code; the second, with the same arguments and the code, does it.

**Two records.** Each change is written to your own Agent access record and to Change history before it is tried, and only while the allowance, made with changes, is still live. So ending administrator tools, ending administration, signing out, revoking the key or losing the Admin role stops a change that was already previewed. A change that went through then has two lines in Change history: the usual one (payment recorded, invoice voided and so on, with its reason) and one saying you used an agent key, which action and how it ended. A refused one has only the second. A change that had already started when you ended the allowance is finished, not cut off part-way; nothing new starts. A code given before you ended administrator tools is not accepted after you allow the key again. That line doesn't name the key, because Change history is kept after an account is deleted.

**What an agent can't do.** No tool deletes a student, gives or removes the Admin role, enters or ends administration, allows a key or changes what a key may do. Those stay in the browser. An invoice email goes to the invoice's own billing recipient; only an invoice whose delivery is unconfirmed can be sent to another address, as on the page. Recording a payment or refund moves no money.

**The support desk.** A support request is private. As in the browser, an administrator reads one only under a grant for that exact request: the inbox shows no subject or text, `admin_take_support_request` grants you the request until your administrator session ends and returns the `grantId` the other tools need, and without a current grant nothing is read or changed. Taking a request means its text goes to the AI service you use the agent with. The first call of a reply or a note shows the exact text and says who will read it. The support desk tools work only where the site has the assignment pages; elsewhere they say it isn't set up. Opening a request is recorded in its history as a read, and so is the first call of acknowledge, reply, note or resolve, because it opens the request to show you what it concerns. A support change is not tied to a revision: withdrawing a request also removes a reply that arrived after the first call. If a call's outcome is uncertain, read the request before trying again, so a reply isn't sent twice. Assigning a request to another staff member, coverage review and support-time grants are not tools.

**Payment reminders.** `admin_send_invoice_reminder`'s first call shows the subject, the text and the address the reminder would go to: the student's current invoice email. The second sends it with the invoice's PDF and answers `sent` or `unconfirmed` (not known either way; it is not sent again by itself). If the email service refuses it, the answer says nothing was sent and the invoice's timeline lists it as failed. A failed or unconfirmed reminder does not count towards the 7 days. On a sample invoice it answers `simulated` and no email goes out. Without an email sender the tool says it isn't set up, as the page then has no Send reminder.

**Issuing invoices.** An issue tool's first call states what would be invoiced: for hours, the hours, rate, subtotal, tax and total; for coaching terms, the version, its dates, price, tax and total, who is billed, and any earlier version with overlapping dates that is already invoiced. An invoice from a draft is not issued if the rate or the hours changed after that first call. Where the site works out the tax, a typed tax is refused; where it doesn't, `taxCents` is required. Issuing never emails the invoice: that is `admin_send_invoice_email`, its own two calls.

## How it is kept safe

- **A key is not a sign-in.** A key is `dne_agent_` followed by 64 characters; a browser session is exactly 64 characters, so a key can't be sent as a cookie, and the endpoint never reads cookies. The value the server uses internally for a key is derived with a secret that exists only in the running process and is never sent anywhere.
- **Only a fingerprint is stored.** The `agent_keys` table holds the SHA-256 of each key, never the key.
- **The existing checks still run.** Each tool calls the same store method as the student's own page, which authorizes the student itself. No store was changed. A write tool reads the record first and sends the revision it read, as the form does, so an out-of-date change is refused the same way.
- **Writing is a property of the key, set once.** Only the Create a key form, behind your sign-in and its CSRF token, makes a key that can make changes. No tool creates a key or changes what a key may do, and keys made before this existed stay read-only.
- **Administrator changes need three separate choices by the same person.** The key was created able to make changes, administration is open in the browser, and the allow form's box was ticked for that key. Each is a form behind sign-in and its CSRF token. The record that must be written before any administrator change checks all three again, in one statement, under the same fence the administrator pages read.
- **Administrator authority is borrowed, never created.** A key never creates an administrator session or a staff account and stores no credential. An allowed key points at the administrator session its owner opened in the browser. On each call the key check confirms that session is not ended or expired, and then every administrator store runs the same check it runs for the browser. So the eight-hour limit, End administration, sign-out and the `platform_admin` boundary apply to the key exactly as they apply to the browser.
- **Only the owner's own browser can allow a key.** It takes the member's session, the administrator session that same browser opened for the same account, the page's CSRF token and one of that member's working keys, in one request.
- **Same-site and CSRF checks are unchanged** for every page. `/mcp` takes only `POST` with a key, refuses a request carrying another site's `Origin`, limits each key to 120 calls a minute and bodies to 64 KB. After 30 refused keys from one address in a minute, that address is answered `429` before the database is read.
- **A key never outlasts your sign-in.** An account with an email or password needs at least one browser still signed in. A browser-only account has one browser; signing it out ends every key made before.
- **One answer for every bad key.** A missing, malformed, unknown, expired or revoked key, or a deleted account, gets the same `401`.

## Protocol

`POST /mcp` speaks JSON-RPC without sessions or streaming. It accepts the stateless revision `2026-07-28` (`server/discover`, version in each request's `_meta`) and the earlier `2025-11-25`, `2025-06-18` and `2025-03-26` revisions, which start with `initialize`. It offers tools only.

**Community pages (#964).** Where a page asks you to tick a box, or the change shows your words to other members or erases them, the tool takes two calls and the first states the page's own wording: the circle sharing policy, that a post is shown to the circle under your pseudonym and may reach the AI service another member uses, the rights you confirm when submitting a contribution, the display permission you give when sharing one. Joining a circle, reporting a post, saving or correcting a private draft and saving a private workflow note take one call, as their forms ask for no tick or keep the result private. A correction carries the revision the agent read, so a draft you changed in between is not overwritten. A contribution can be shared only after a reviewer has accepted that exact revision, and reconsideration only after a moderator has hidden your post; those staff steps have no student tool. One confirmation makes at most one post, registration or share. The Contribute form also counts new drafts against a limit per visitor address; an agent key is held to its 30 changes a minute instead.

## No tool on purpose

- **Agent keys.** No tool creates a key, allows it administrator tools or widens what it may do. A key can only end its own administrator tools.
- **Deleting an account, giving or removing the Admin role, entering administration.** Browser-only by owner decision.
- **Administration status.** The Administration page only says whether this account may enter; whether a session is open is known from the browser's own cookie. An agent sees the administrator tools listed only while its key is allowed.
- **Operation result pages.** They are opened with an operation key that only the browser form holds. After an uncertain outcome a tool tells the agent to read the record instead.
- **The coaching attention marker.** It is a count in the page header; `get_coaching_hours` lists the saved periods with their state.

## Not yet

**Other members' words.** The community tools return other members' circle posts under a circle pseudonym and shared contributions under the attribution their author chose, as the pages do, and never a name or an account reference. That text goes to the AI service the reading student uses; **Terms and privacy** says so.

Studying a lesson and asking it a question store nothing and have no tool. Password, email and sign-out are browser only by owner decision. (A student cancelling future billing through an agent adds its usual Change history entry naming the student; that entry does not say an agent was used. The student's own Agent access record does.) Account deletion, the Admin role and entering administration stay browser-only by owner decision. Confirmation codes and the per-minute limits are kept in the running process, which is right while the site runs as one process.
