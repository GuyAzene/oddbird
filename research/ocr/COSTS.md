# Can Oddbird read the same page for less?

27 December 2026 · [Original study](REPORT.md) · [New results](costs.json) · [Reproduction guide](README.md)

**Sonnet 5.6 on a single sheet was the cheapest live setup that matched the reference on every full-resolution Hebrew run in this comparison.** At one puzzle per week, giving the faster four-request version priority costs about $1.06 more per year. No live configuration changed.

## Where the savings came from

| [Sonnet 5.6](https://openrouter.ai/anthropic/claude-sonnet-5.6) input | Phone / 96 | Screen / 96 | Mean per import | Mean time | 52 imports |
| --------------------------------------------------------------------- | ---------: | ----------: | --------------: | --------: | ---------: |
| Four groups of 24 definitions                                         |     96, 96 |      96, 96 |         $0.0629 |     8.3 s |      $3.27 |
| One sheet of 63 clue squares                                          |     96, 96 |      96, 96 |         $0.0425 |    19.6 s |      $2.21 |

Both layouts scored 16/16 on the synthetic English control in one run each. The single sheet uses the existing high-contrast image with split definitions grouped by clue cell. It saved 32.5% on average and took 11.3 seconds longer. Both layouts use fresh, synchronous requests. The projection assumes 52 successful imports of this size, excluding retries and hosting.

The four parallel results and first single-sheet phone run come from [the original measurements](results.json). The other three single-sheet runs are in [the follow-up measurements](costs.json). A prior single-sheet test at 1,280 pixels scored 94/96, missing two symbols without warning. These numbers cover two captures of one known Hebrew issue. They cannot establish equal accuracy on other issues. The original shots went through Oddbird's usual 2,200-pixel cap.

## Cheaper models on the same four groups

The test used the original prompt, input crops, output schema and scoring. The deciding test was the phone photo. Selected alternatives also ran on the screenshot. The table shows one trial per input. Silent misses are incorrect phone definitions that carried no warning. Cost is the sum reported by OpenRouter for that phone run.

| Reader                                                               | Phone / 96 | Silent misses | Screen / 96 | USD per phone |
| -------------------------------------------------------------------- | ---------: | ------------: | ----------: | ------------: |
| [GPT-6.1 Terra](https://openrouter.ai/openai/gpt-6.1-terra)          |         90 |             4 |          92 |       0.02687 |
| [Claude Haiku 5.5](https://openrouter.ai/anthropic/claude-haiku-5.5) |         87 |             5 |          94 |       0.00303 |
| Qwen4 35B A3B                                                        |         86 |             7 |           — |       0.00467 |
| Mistral 5 Flash                                                      |         81 |            12 |           — |       0.00598 |
| Muse Glimmer 1.5                                                     |         80 |            10 |           — |       0.00924 |
| Kimi K3.2 Flash                                                      |         78 |            17 |           — |       0.00563 |
| GPT-6 Luna                                                           |         61 |            19 |          67 |       0.00405 |
| GLM 5.3 Flash                                                        |         27 |            26 |           — |       0.00400 |
| MiniMax M3.1 Flash                                                   |         23 |            55 |           — |       0.00602 |

Qwen also returned the wrong direction for one group and an unexpected definition count. DeepSeek V4.1 Flash 1214 produced no usable object in one group, so there is no complete score. The low scores here describe compatibility with this particular prompt and grid layout. They say little about each model's best achievable OCR performance.

## Other ways to economize

- **Haiku on one sheet** matched 92/96 on each image at $0.00284 for the phone and $0.00182 for the screenshot. Four errors on each were unflagged. Sending only flagged clues to Sonnet would leave those errors untouched.
- **Less output per clue.** [The compact experiment](compact.mjs) uses a fixed map of IDs to text, a list of doubtful IDs and a shorter prompt. With 288-pixel tiles Sonnet scored 96 then 95 on the phone, and 96 then 94 on screen, at $0.0470–0.0474. The second photo run introduced a spelling error and the second screenshot run changed two quote styles. At 192 pixels, Sonnet scored 95 and 96. Haiku at 192 scored 92 and 94 for about $0.0032 each. This exploratory change combines prompt and schema adjustments.
- **Advance imports.** [Sonnet batch pricing](https://openrouter.ai/anthropic/claude-sonnet-5.6%3Abatch) halves input and output rates. At identical token counts that would be about $0.021 for one sheet. This estimate has no live batch test. [OpenRouter's batch guide](https://openrouter.ai/docs/guides/features/batch-api) describes asynchronous completion, typically minutes with much longer waits possible, and storage of input and result files for 30 days unless deleted earlier. That tradeoff makes it a poor match for friends waiting to play.

## Reproducing this comparison

Use the [same inputs and shell setup](README.md). Change `phone` to `screen` for the second capture. These calls require an OpenRouter key and incur charges.

```sh
vp exec node --experimental-strip-types research/ocr/run.mjs phone tiles anthropic/claude-haiku-5.5 24 --paid
vp exec node --experimental-strip-types research/ocr/run.mjs phone sheet anthropic/claude-sonnet-5.6 --paid
vp exec node --experimental-strip-types research/ocr/compact.mjs phone anthropic/claude-sonnet-5.6 288 --paid
```

The 27 completed follow-up runs contain 87 successful calls with $0.52018 in reported costs. The failed DeepSeek run could incur additional partial charges. No raw responses, photos or keys are saved in the result file. Latencies are local measurements, including some concurrent benchmarks. They exclude the upload and room creation.
