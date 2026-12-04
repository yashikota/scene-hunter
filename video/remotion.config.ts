import { Config } from "@remotion/cli/config";

// クラウドの作業環境などで Remotion の Chrome を落とせないときは、REMOTION_CHROME に手元の Chromium を指定する
if (process.env.REMOTION_CHROME) Config.setBrowserExecutable(process.env.REMOTION_CHROME);
Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(92);
