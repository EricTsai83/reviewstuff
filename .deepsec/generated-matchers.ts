import { compileDeclarativeMatchers, type DeepsecPlugin } from "deepsec/config";

const specs = [
  {
    "version": 1,
    "slug": "reviewstuff-yaml-config",
    "description": "Repository YAML parsing and validation through the Reviewstuff Effect schema.",
    "noiseTier": "normal",
    "filePatterns": [
      "src/config/config-service.ts",
      "src/config/schema.ts",
      "src/config/yaml-parser.ts"
    ],
    "patterns": [
      {
        "source": "^[ \\t]*const[ \\t]+document[ \\t]*=[ \\t]*parseDocument\\([ \\t]*contents[ \\t]*,[ \\t]*\\{",
        "flags": "m",
        "label": "Parse repository configuration with the YAML document parser"
      },
      {
        "source": "^export[ \\t]+const[ \\t]+ReviewstuffConfigSchema[ \\t]*=[ \\t]*Schema\\.Struct\\([ \\t]*\\{",
        "flags": "m",
        "label": "Define the root repository configuration schema"
      },
      {
        "source": "^[ \\t]*Effect\\.flatMap\\([ \\t]*Schema\\.decodeUnknownEffect\\([ \\t]*ReviewstuffConfigSchema[ \\t]*,",
        "flags": "m",
        "label": "Decode parsed configuration through the Effect schema"
      }
    ],
    "examples": [
      "  const document = parseDocument(contents, {",
      "export const ReviewstuffConfigSchema = Schema.Struct({",
      "    Effect.flatMap(Schema.decodeUnknownEffect(ReviewstuffConfigSchema, {"
    ],
    "closesSurfaceIds": [
      "repository-config"
    ]
  },
  {
    "version": 1,
    "slug": "reviewstuff-engine-result-ingestion",
    "description": "OpenAI response and Codex final-message ingestion, shared structured-output decoding, and finding anchoring against reviewed patches.",
    "noiseTier": "normal",
    "filePatterns": [
      "src/engines/codex-cli-review-engine.ts",
      "src/engines/openai-responses-review-engine.ts",
      "src/engines/review-output.ts",
      "src/review/finding-anchor.ts"
    ],
    "patterns": [
      {
        "source": "^[ \\t]*const[ \\t]+lastMessage[ \\t]*=[ \\t]*yield\\*[ \\t]+directory\\.readFile\\(",
        "flags": "m",
        "label": "Read the Codex final message from the scratch directory"
      },
      {
        "source": "^[ \\t]*body:[ \\t]*await[ \\t]+readBoundedResponseBody\\([ \\t]*response[ \\t]*,[ \\t]*request\\.maxResponseBytes[ \\t]*\\)",
        "flags": "m",
        "label": "Read the OpenAI response body with its configured byte limit"
      },
      {
        "source": "^const[ \\t]+decodeReviewOutput[ \\t]*=[ \\t]*Schema\\.decodeUnknownEffect\\([ \\t]*reviewOutput\\.codec[ \\t]*,",
        "flags": "m",
        "label": "Decode engine findings with the shared structured-output codec"
      },
      {
        "source": "^export[ \\t]+const[ \\t]+anchorFindings[ \\t]*=[ \\t]*\\(",
        "flags": "m",
        "label": "Anchor candidate findings to reviewed patch contents"
      }
    ],
    "examples": [
      "      const lastMessage = yield* directory.readFile(",
      "    body: await readBoundedResponseBody(response, request.maxResponseBytes),",
      "const decodeReviewOutput = Schema.decodeUnknownEffect(reviewOutput.codec, {",
      "export const anchorFindings = ("
    ],
    "closesSurfaceIds": [
      "review-engine-results"
    ]
  }
];

export const generatedMatchersPlugin: DeepsecPlugin = {
  name: "deepsec-generated-matchers",
  matchers: compileDeclarativeMatchers(specs),
};
