# bug-triage-bot

A Slack bot that triages bug reports: it drafts a GitHub issue, points out likely duplicates, and writes to GitHub only after someone clicks. A weekend showcase project, installable in your own accounts.

https://github.com/user-attachments/assets/86ea68a9-27e0-46a0-b639-729d4d8665ca

## Design principle

**The AI suggests, a human decides.**

- Nothing is written to GitHub until someone clicks a button.
- The function that talks to the model (`triage`) only has a read-only GitHub token. Only the `action` function, which runs after a click, can write.

## Flow

1. A message is posted in one private Slack channel.
2. An ingress Lambda verifies the Slack signature, queues the message in SQS and answers within 3 seconds.
3. A triage Lambda reads the open GitHub issues, asks an OpenAI model for a draft and likely duplicates, stores the result in DynamoDB and replies in Slack with buttons.
4. Nothing is written to GitHub until someone clicks a button. Only the action Lambda has write access.

Failed messages go to a dead-letter queue with an alarm.

## Stack

TypeScript on AWS Lambda (Node.js 24), Terraform, SQS, DynamoDB, SSM Parameter Store, OpenAI API.

The model call lives in a single module so the provider can be swapped.

## What the model sees, and how duplicates are matched

For each report, one request goes to the OpenAI Responses API, with `store: false`. It contains:

- the text of the Slack report;
- for each of the 100 most recent open issues (pull requests excluded): its number, title and description cut at 1000 characters;
- fixed instructions and a strict output format (title, description, duplicates).

Slack user and channel IDs, issue authors, URLs, comments and secrets are not sent.

There are no embeddings and no similarity score. The model reads the report and the open issues, then lists at most three issues that plausibly describe the same underlying bug, most likely first, with a one-sentence reason. Any issue number that was not in the list it received is dropped. Closed issues are not compared.

Duplicates are suggestions: they appear next to the buttons, and a human decides. Their quality has not been measured on a large set of reports.

## Installation

Everything runs in your own AWS, Slack, GitHub and OpenAI accounts. Drafts are always written in English, whatever the language of the report.

### Prerequisites

- An AWS account, with permission to create IAM roles, Lambda functions, SQS queues, DynamoDB tables, SNS topics, CloudWatch resources and SSM parameters.
- [AWS CLI](https://docs.aws.amazon.com/cli/) 2.32.0 or later with [`aws login`](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html) (or any other credentials Terraform can read). Unless you sign in as root, `aws login` also needs the `SignInLocalDevelopmentAccess` managed policy.
- [Git](https://git-scm.com).
- [Terraform](https://developer.hashicorp.com/terraform/install) 1.9 or later.
- [Node.js](https://nodejs.org) 24 or later and [pnpm](https://pnpm.io).
- A Slack workspace where you can install apps, with a private channel for bug reports.
- A GitHub repository with Issues enabled.
- An [OpenAI API](https://platform.openai.com) account with credit.

### 1. Deploy

Create the [OpenAI and GitHub secrets](#secrets) first. Without them, queued reports and clicks fail and end up in a dead-letter queue.

Copy the channel ID first: open the channel, click its name, the ID is at the bottom of the panel.

```bash
git clone https://github.com/benjaminguichardpro-lgtm/bug-triage-bot.git
cd bug-triage-bot
pnpm install
pnpm build
aws login
cd infra
cp terraform.tfvars.example terraform.tfvars   # then edit it
terraform init
terraform plan
terraform apply
```

AWS then emails a subscription confirmation to `alarm_email`. Accept it, otherwise alarms are not delivered.

Terraform state is kept locally in `infra/` and is ignored by git. Keep that file: without it Terraform no longer knows what it created.

Run `pnpm build` again before each `terraform apply` that should ship code changes.

### 2. Create the Slack app

1. Print the URL: `terraform output -raw slack_request_url`.
2. In [`slack/manifest.yaml`](slack/manifest.yaml), copy the content and replace both `REPLACE_WITH_SLACK_REQUEST_URL` with that URL.
3. On [api.slack.com/apps](https://api.slack.com/apps), choose **Create New App**, **From a manifest**, pick your workspace and paste. Slack may say the URL is not verified yet.
4. Store the signing secret (see [Secrets](#secrets)).
5. In the app settings, open **Event Subscriptions** and retry the verification until the URL shows **Verified**.
6. Open **Install App** and install it in your workspace.
7. In your channel, type `/invite @bug-triage-bot`.
8. Store the **Bot User OAuth Token** (see [Secrets](#secrets)).

To check, post a bug report in the channel. The bot replies in its thread within a minute. If it does not, read the logs of the function involved: `ingress` (message received), `triage` (draft and reply) or `action` (button click).

```bash
aws logs tail /aws/lambda/<name_prefix>-triage --since 15m --region <your-region>
```

A report or click that fails three times moves to a dead-letter queue and you get an email. After fixing the cause, open that queue in the SQS console and choose **Start DLQ redrive**.

### Configuration

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `aws_region` | yes | | Region to deploy into |
| `alarm_email` | yes | | Recipient of failure alarms |
| `slack_channel_id` | yes | | The one channel to watch |
| `github_repository` | yes | | The one repository, as `owner/name` |
| `openai_model` | no | `gpt-6-luna` | Model that drafts issues. It must support Structured Outputs and reasoning effort |
| `name_prefix` | no | `bug-triage-bot` | Prefix for resource names |
| `worker_timeout_seconds` | no | `60` | Consumer timeout (60 to 900), drives the queue visibility timeout |
| `max_receive_count` | no | `3` | Attempts before the dead-letter queue |

### Remove

```bash
pnpm build
cd infra
terraform destroy
```

This deletes the AWS resources, including stored drafts. It does not touch what you created by hand, so also:

- delete the `/<name_prefix>/...` parameters in Parameter Store;
- delete the Slack app;
- revoke the two GitHub tokens and the OpenAI key.

## Secrets

No secret is stored in this repository or in Terraform state. Secrets are created by hand in SSM Parameter Store as `SecureString` parameters.

In the AWS console, in the region you chose for the deployment (`aws_region`), open **Systems Manager**, **Parameter Store**, **Create parameter**. Use tier **Standard**, type **SecureString** and the default KMS key.

| Parameter name | Where to find the value |
|---|---|
| `/<name_prefix>/slack-signing-secret` | Slack app settings, **Basic Information**, **App Credentials**, **Signing Secret** |
| `/<name_prefix>/slack-bot-token` | Slack app settings, **OAuth & Permissions**, **Bot User OAuth Token** (starts with `xoxb-`) |
| `/<name_prefix>/openai-api-key` | See below |
| `/<name_prefix>/github-read-token` | See below |
| `/<name_prefix>/github-write-token` | See below |

A changed secret is picked up within five minutes.

### OpenAI key

1. Create a project for the bot in the [OpenAI dashboard](https://platform.openai.com).
2. **Before creating a key**, set a monthly spend limit on that project and turn on **Enforce a hard limit** ([guide](https://developers.openai.com/api/docs/guides/spend-limits)). A spend alert alone blocks nothing.
3. Create an API key in that project.

### GitHub read token

Create a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new):

- **Resource owner**: the account or organization that owns the repository. An organization may have to approve the token before it works.
- **Repository access**: only the one repository.
- **Permissions**: **Issues**, **Read-only** (GitHub adds read access to metadata).
- Set an expiry date and note it: the bot stops reading when the token expires.

### GitHub write token

Create a second fine-grained token, with the same resource owner and repository access, and **Issues**, **Read and write**. Only the function that runs button clicks can read it.

Issues and comments are published under the name of whoever created this token.

## Buttons

- **Create issue** opens the drafted issue. **Comment on #N** adds the draft as a comment. **Dismiss** writes nothing.
- Anyone in the watched channel can click. The first click wins, and the buttons are then replaced by the result.
- `@` mentions from reports are defused, so they notify nobody on GitHub.

## Data and limits

- The report text and the titles and descriptions of open issues are sent to OpenAI, with `store: false`.
- Only the 100 most recent open issues are compared, with descriptions cut at 1000 characters.
- Reports and drafts are kept in DynamoDB for 30 days.
- A crash between the Slack reply and its confirmation can repeat the reply.
- Buttons stop working 30 days after the draft, when it is deleted.

## Development

```bash
pnpm typecheck
pnpm test
pnpm build
```

## Out of scope

Web interface, multiple channels, multiple repositories.

## License

[MIT](LICENSE)
