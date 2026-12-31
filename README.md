# Last Look

Checks a finished film before it is delivered. Open an MP4 or MOV: the page measures every
frame, the whole mix and the caption timing in the browser, marks the faults on a film
strip, and builds the revision request. The film is never uploaded.

An open agentic website, built on the [MVP profile](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md).

## Agents

`last_look.hocon` is the source, `last_look.network.json` the published network. Numbers
come from code, words from the agents: an agent can reword a request, but the page keeps the
list of findings, timecodes and measured values, and refuses unknown ids.

| Agent | Job | Actions |
| --- | --- | --- |
| review_supervisor | Talks to the visitor, records decisions | get_review, set_destination, decide_finding, add_note, jump_to, check_delivery |
| sound_desk | Loudness second by second | get_sound, get_review |
| picture_desk | Shot list, black frames, held pictures | get_shots |
| captions_desk | Caption text and timing | get_captions |
| request_writer | Words the revision request | get_review, word_request |

Other agent sites can call the network at `<site address>/last_look`. They get one read,
`check_delivery`, which compares numbers they already have with a destination.

## Files

- `js/mp4.js`, `js/loudness.js`, `js/picture.js`, `js/captions.js`: measurements, no page code
- `js/review.js`, `js/profiles.js`: findings, decisions, destinations
- `js/capture.js`: decoding with WebCodecs and Web Audio
- `js/app.js`, `site-actions.js`, `bridge/`: the page, the agents' actions, the shared read
- `runtime/`: the reference browser runtime, unchanged (see its LICENSE.txt)
- `media/`: an invented advert with six planted faults, built by `tools/make_sample.py`

## Run and check

From a clone of [agentic-web](https://github.com/cognizant-ai-labs/agentic-web) next to this folder:

```shell
node ../agentic-web/skills/agentify-website/scripts/serve_site.mjs . --port 8080
node --test "tests/*.test.mjs"
node ../agentic-web/conformance/check_site.mjs http://localhost:8080/ --local-site --scripted-only
```

## Limits

- Needs a browser with WebCodecs, and a format it can decode. Export ProRes masters to H.264 first.
- Files up to 700 MB. A dissolve is not counted as a cut.
- Your messages, the measurements, notes, caption text and film name go to the AI provider you choose.
- It cannot judge story, continuity, spelling inside the picture, or rights.

Made with AI coding tools. Fonts: Barlow and Courier Prime, SIL Open Font License.
