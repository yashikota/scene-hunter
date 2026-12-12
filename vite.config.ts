import { execFileSync } from "node:child_process";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite-plus";
import { paraglideVitePlugin } from "@inlang/paraglide-js";
import { voidPlugin } from "void";

// voidPlugin は独自に dev サーバーを張るため、vitest の中では読み込まない。
const underTest = Boolean(process.env.VITEST);
// SH_CLIENT_ONLY=1 vp dev：API や Cloudflare の binding を使わず、画面だけを出す（/__screens の確認用）。
const clientOnly = Boolean(process.env.SH_CLIENT_ONLY);

/**
 * 画面（client）のビルドが終わったら、紹介のページを言語ごとの HTML に書き出す（scripts/prerender-lp.ts）。
 * `void deploy --platform cloudflare` は自分で vite build を回すので、package.json の build ではなくここで行う。
 */
const prerenderLp = (): Plugin => ({
  name: "sh-prerender-lp",
  apply: "build",
  closeBundle: {
    sequential: true,
    order: "post",
    handler() {
      if (this.environment?.name !== "client") return;
      execFileSync(process.execPath, ["scripts/prerender-lp.ts"], { stdio: "inherit" });
    },
  },
});

/**
 * 画面（client）では BudouX の HTML の読み取りにブラウザの DOMParser を使わせる。
 * BudouX は package.json の browser で module/dom.js を dom-browser.js に差し替えるつもりだが、このビルドでは効かず、
 * Node 向けの linkedom（CSS の解析まで入っていて gzip で 100 KB を超える）が画面の JS に入っていた。
 */
const budouxBrowserDom = (): Plugin => ({
  name: "sh-budoux-browser-dom",
  enforce: "pre",
  resolveId(source, importer) {
    if (this.environment?.name !== "client" || source !== "./dom.js") return null;
    if (!importer || !/[\\/]budoux[\\/]module[\\/]html_processor\.js$/.test(importer)) return null;
    return importer.replace(/html_processor\.js$/, "dom-browser.js");
  },
});

export default defineConfig({
  plugins: underTest
    ? [react()]
    : [
        ...(clientOnly ? [] : [voidPlugin(), prerenderLp()]),
        budouxBrowserDom(),
        tanstackRouter({
          target: "react",
          routesDirectory: "./src/client/routes",
          generatedRouteTree: "./src/client/routeTree.gen.ts",
          autoCodeSplitting: true,
        }),
        react(),
        paraglideVitePlugin({
          project: "./project.inlang",
          outdir: "./src/client/paraglide",
          strategy: ["globalVariable", "baseLocale"],
        }),
      ],
  lint: {
    // 生成物と検証用の使い捨てコードは検査しない
    ignorePatterns: [
      "src/client/paraglide/**",
      "src/client/routeTree.gen.ts",
      "docs/**",
      ".superpowers/**",
    ],
    plugins: [
      "eslint",
      "typescript",
      "unicorn",
      "oxc",
      "react",
      "import",
      "jsx-a11y",
      "promise",
      "vitest",
    ],
    // 間違いと、ほぼ間違いのコードは警告ではなくエラーにする（CI は --deny-warnings で警告でも落とす）
    categories: { correctness: "error", suspicious: "error" },
    options: { typeAware: true },
    rules: {
      // 新しい JSX transform なので React を import しない
      "react/react-in-jsx-scope": "off",
      // props の関数は interface のメソッド記法で書いており、this を使わないので外して呼んでよい
      "typescript/unbound-method": "off",
      // any と as（型の言い張り）は使わない。外から来る値（JSON、env）は unknown で受けて、確かめてから使う。
      // as const だけは型を狭めるだけなので許す
      "typescript/no-explicit-any": "error",
      "typescript/consistent-type-assertions": ["error", { assertionStyle: "never" }],
      "typescript/no-unsafe-assignment": "error",
      "typescript/no-unsafe-member-access": "error",
      "typescript/no-unsafe-call": "error",
      "typescript/no-unsafe-return": "error",
      "typescript/no-unsafe-argument": "error",
      // 役割（status、alert など）を明示する書き方を残す
      "jsx-a11y/prefer-tag-over-role": "off",
      // 小さなヘルパーを使う場所の近くに置く書き方を許す
      "unicorn/consistent-function-scoping": "off",
      "vitest/require-mock-type-parameters": "off",
      // ---- pedantic / perf から、バグや無駄につながるものを選んでエラーにする ----
      // default のある switch は網羅したとみなす。union を足して case を書き忘れたら、default の無い switch で気づく
      "typescript/switch-exhaustiveness-check": [
        "error",
        { considerDefaultExhaustiveForUnions: true },
      ],
      "typescript/no-misused-promises": "error",
      "typescript/no-deprecated": "error",
      "typescript/prefer-includes": "error",
      // 受け取った失敗（unknown）をそのまま渡すのは許す
      "typescript/prefer-promise-reject-errors": ["error", { allowThrowingUnknown: true }],
      "unicorn/prefer-string-replace-all": "error",
      // mockResolvedValue(undefined) や useState(undefined) のような、引数の undefined は書いてよい
      "unicorn/no-useless-undefined": ["error", { checkArguments: false }],
      "unicorn/no-useless-promise-resolve-reject": "error",
      "unicorn/no-negation-in-equality-check": "error",
      "unicorn/prefer-type-error": "error",
      "unicorn/prefer-query-selector": "error",
      // useEffect の後始末を返す・返さないの書き分けは React の決まりどおり（関数の戻り値の抜けは tsc の noImplicitReturns で見る）
      "typescript/consistent-return": "off",
      // then の中で副作用だけを起こす書き方を許す（floating promise は typescript/no-floating-promises で見る）
      "promise/always-return": "off",
      // React Compiler 向けの規則。このアプリは Compiler を使わず、依存の抜けは react-hooks/exhaustive-deps で見る
      "react/refs": "off",
      "react/set-state-in-effect": "off",
      "react/exhaustive-effect-dependencies": "off",
      "react/memo-dependencies": "off",
      "react/immutability": "off",
      // 開いたダイアログやシートの最初のボタンにフォーカスを移すのに使う
      "jsx-a11y/no-autofocus": "off",
      // Promise の結果をコールバックに渡す橋渡し（onClose など）は意図した書き方
      "promise/no-callback-in-promise": "off",
      // CSS は副作用の import で読み込む
      "import/no-unassigned-import": ["error", { allow: ["**/*.css"] }],
      // やり残しの目印（terms の語）を書いてコメントに逃げない。やるなら今やり、やらないなら理由を書く
      "eslint/no-warning-comments": [
        "error",
        { terms: ["todo", "fixme", "xxx", "hack"], location: "anywhere" },
      ],
    },
    overrides: [
      {
        // アプリ本体（画面、サーバー、共有のコード）は await しない async を作らない
        files: ["src/**", "routes/**", "crons/**"],
        rules: {
          "typescript/require-await": "error",
        },
      },
      {
        // 画面の文言は paraglide の m.<キー>() から出す（記号や数字も、言語で変わりうるので訳の側に置く）
        files: ["src/client/**/*.tsx"],
        rules: {
          "react/jsx-no-literals": ["error", { noStrings: true, ignoreProps: true }],
        },
      },
      {
        // LP の遊び方の動画（YouTube の埋め込み）。プレイヤーに allow-scripts と allow-same-origin の両方が要る
        // （別オリジンなのでこのページには入れない）。このファイルだけ外す
        files: ["src/client/screens/HowToVideo.tsx"],
        rules: {
          "react/iframe-missing-sandbox": "off",
        },
      },
      {
        files: ["tests/**"],
        rules: {
          "eslint/no-shadow": "off",
          "typescript/no-extraneous-class": "off",
          // e2e でページに仕込む window.__shForge などを使う
          "eslint/no-underscore-dangle": "off",
          "vitest/expect-expect": ["error", { assertFunctionNames: ["expect", "expectPoints"] }],
        },
      },
      {
        // DST・負荷テスト・モデル検査・PBT の土台（docs/verification.md、docs/perf.md）。不変条件は状態に応じて、ハーネスの関数の中で確かめるので、
        // 条件つきの expect とテストの外の expect を許す。expect(値, 失敗の説明) の 2 引数も使う。
        files: [
          "tests/dst/**",
          "tests/model/**",
          "tests/perf/**",
          "tests/unit/gameModel.ts",
          "tests/unit/gmMachine.model.test.ts",
          "tests/unit/game.pbt.test.ts",
        ],
        rules: {
          "vitest/no-conditional-expect": "off",
          "vitest/no-standalone-expect": "off",
          "vitest/valid-expect": ["error", { maxArgs: 2 }],
          "vitest/expect-expect": [
            "error",
            {
              assertFunctionNames: [
                "expect",
                "fc.assert",
                "explore",
                "runCamera",
                "room.playAll",
                "playOneGame",
                "check",
                "phase",
              ],
            },
          ],
        },
      },
    ],
  },
  fmt: {
    printWidth: 100,
    // 生成物と検証用の使い捨てコードは整形しない
    ignorePatterns: [
      "src/client/paraglide/**",
      "src/client/routeTree.gen.ts",
      "docs/**",
      ".superpowers/**",
      // Modern Web Guidance のスキル（npx modern-web-guidance install で入れたものをそのまま置く）
      ".claude/skills/**",
      "skills-lock.json",
    ],
  },
  test: {
    // SH_TEST=dst のときは決定的シミュレーションテスト（tests/dst。pnpm dst）だけを、
    // SH_TEST=perf のときは大人数の負荷テスト（tests/perf。pnpm perf）だけを、
    // SH_TEST=model のときは大きな部屋の分けた総当たり（tests/model。pnpm model）だけを回す
    include:
      process.env.SH_TEST === "dst"
        ? ["tests/dst/**/*.test.ts"]
        : process.env.SH_TEST === "perf"
          ? ["tests/perf/**/*.test.ts"]
          : process.env.SH_TEST === "model"
            ? ["tests/model/**/*.test.ts"]
            : ["tests/unit/**/*.test.{ts,tsx}"],
    // DST のメモリの Relay は @moq/net の publisher で中継するので、@moq/net どうしの組み合わせでだけ、
    // 購読のストリームが SUBSCRIBE_END なしに閉じたと @moq/net の中で投げられる（本番の Relay は Rust 製で起きない）。
    // ゲームの進み方には関わらないので、これだけは見逃す。ほかの未処理の例外はテストの失敗にする。
    onUnhandledError: (e) =>
      !(
        (process.env.SH_TEST === "dst" || process.env.SH_TEST === "perf") &&
        e.message.includes("subscribe stream ended without SUBSCRIBE_END")
      ),
    setupFiles: ["tests/unit/setup.ts"],
    // カバレッジは pnpm test:coverage（CI）で測り、下回ったら落とす。閾値は測った値の少し下に置き、上がったら上げる
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}", "routes/**/*.ts", "crons/**/*.ts"],
      exclude: ["src/client/paraglide/**", "src/client/routeTree.gen.ts", "src/client/dev/**"],
      reporter: ["text-summary", "text", "json-summary"],
      thresholds: { statements: 80, branches: 74, functions: 76, lines: 82 },
    },
    // 画面のテスト（happy-dom）で Google Fonts の CSS を取りに行かない
    environmentOptions: {
      happyDOM: {
        settings: { disableCSSFileLoading: true, handleDisabledFileLoadingAsSuccess: true },
      },
    },
  },
});
