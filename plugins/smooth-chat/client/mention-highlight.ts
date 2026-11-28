// A small highlighter for the few lines a mention preview shows: comments, strings, numbers,
// keywords, tags and properties, by language family (`languageOf` in shared/mentions.ts). The
// colors are Paseo's default syntax palette (packages/highlight/src/colors.ts).

export type TokenKind =
  | "keyword"
  | "comment"
  | "string"
  | "number"
  | "tag"
  | "property"
  | "heading";

export interface Token {
  text: string;
  kind: TokenKind | null;
}

const C_KEYWORDS =
  "abstract as async await break case catch class const continue declare default defer delete do else enum export extends false final finally fn for from func function go if impl implements import in instanceof interface let match mod mut new nil null package private protected pub public readonly return self static struct super switch this throw throws true try type typeof undefined use var void when where while yield";
const HASH_KEYWORDS =
  "and as assert async await break case class continue def del do done elif else end esac except False fi finally for from function if import in is lambda local module None nonlocal not or pass raise require return then True try unless until while with yield";
const SQL_KEYWORDS =
  "add alter and as asc by case create delete desc distinct drop else end exists from function group having if in index inner insert into is join key left like limit local not null on or order outer primary references return returns select set table then union unique update values when where with";

function words(list: string, insensitive = false): RegExp {
  return new RegExp(String.raw`^(?:${list.split(" ").join("|")})$`, insensitive ? "i" : "");
}

interface Family {
  pattern: RegExp;
  keywords?: RegExp;
}

const STRING = String.raw`"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?`;
const NUMBER = String.raw`\b(?:0x[\da-f]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)\b`;
const WORD = String.raw`[A-Za-z_$][\w$]*`;

const FAMILIES: Record<string, Family> = {
  ts: {
    pattern: new RegExp(
      String.raw`(?<comment>\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|(?<string>${STRING}|\x60(?:[^\x60\\]|\\.)*\x60?)|(?<number>${NUMBER})|(?<word>${WORD})`,
      "gi",
    ),
    keywords: words(C_KEYWORDS),
  },
  c: {
    pattern: new RegExp(
      String.raw`(?<comment>\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|^\s*#[^\n]*)|(?<string>${STRING})|(?<number>${NUMBER})|(?<word>${WORD})`,
      "gim",
    ),
    keywords: words(C_KEYWORDS),
  },
  css: {
    pattern: new RegExp(
      String.raw`(?<comment>\/\*[\s\S]*?(?:\*\/|$))|(?<string>${STRING})|(?<number>-?\d+(?:\.\d+)?(?:[a-z%]+)?)|(?<property>[\w-]+(?=\s*:))|(?<tag>[.#]?[\w-]+(?=[^{};]*\{))`,
      "gi",
    ),
  },
  hash: {
    pattern: new RegExp(
      String.raw`(?<comment>#[^\n]*)|(?<string>${STRING})|(?<number>${NUMBER})|(?<property>^[ \t-]*[\w.-]+(?=\s*[:=]))|(?<word>${WORD})`,
      "gim",
    ),
    keywords: words(HASH_KEYWORDS),
  },
  sql: {
    pattern: new RegExp(
      String.raw`(?<comment>--[^\n]*)|(?<string>${STRING})|(?<number>${NUMBER})|(?<word>${WORD})`,
      "gi",
    ),
    keywords: words(SQL_KEYWORDS, true),
  },
  json: {
    pattern: new RegExp(
      String.raw`(?<property>"(?:[^"\\\n]|\\.)*"(?=\s*:))|(?<string>"(?:[^"\\\n]|\\.)*"?)|(?<number>-?${NUMBER})|(?<word>true|false|null)`,
      "g",
    ),
    keywords: /^(?:true|false|null)$/,
  },
  markup: {
    pattern: new RegExp(
      String.raw`(?<comment><!--[\s\S]*?(?:-->|$))|(?<tag><\/?[\w:-]+|\/?>)|(?<property>\s[\w:@.-]+(?==))|(?<string>${STRING})`,
      "g",
    ),
  },
  markdown: {
    pattern: /(?<heading>^#{1,6} [^\n]*)|(?<string>`[^`\n]*`)|(?<tag>^\s*(?:[-*+]|\d+\.) )/gm,
  },
};

/** `code` split into tokens; joining their text gives `code` back. */
export function tokenize(code: string, language: string): Token[] {
  const family = FAMILIES[language];
  if (!family) return [{ text: code, kind: null }];
  const tokens: Token[] = [];
  let last = 0;
  const push = (text: string, kind: TokenKind | null) => {
    if (!text) return;
    const previous = tokens.at(-1);
    if (previous && previous.kind === kind) previous.text += text;
    else tokens.push({ text, kind });
  };
  family.pattern.lastIndex = 0;
  for (const match of code.matchAll(family.pattern)) {
    if (!match[0]) continue;
    push(code.slice(last, match.index), null);
    const groups = match.groups ?? {};
    const kind = (Object.keys(groups) as (TokenKind | "word")[]).find(
      (name) => groups[name] !== undefined,
    );
    if (kind === "word") push(match[0], family.keywords?.test(match[0]) ? "keyword" : null);
    else push(match[0], kind ?? null);
    last = match.index + match[0].length;
  }
  push(code.slice(last), null);
  return tokens;
}

export const TOKEN_COLORS = {
  light: {
    keyword: "#cf222e",
    comment: "#6e7781",
    string: "#0a3069",
    number: "#0550ae",
    tag: "#116329",
    property: "#0550ae",
    heading: "#0550ae",
  },
  dark: {
    keyword: "#ff7b72",
    comment: "#8b949e",
    string: "#a5d6ff",
    number: "#79c0ff",
    tag: "#7ee787",
    property: "#79c0ff",
    heading: "#79c0ff",
  },
} satisfies Record<"light" | "dark", Record<TokenKind, string>>;
