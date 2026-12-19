// Picture: one picture across its Keys, and another while any of them is down; an animated GIF or WebP plays. The way to
// give Keys pictures that do something without writing an Applet.
import { defineApplet, draw, type PictureSetting, type Pixels } from "masterhub";

/** A picture fitted to the Surface: its frames, and how long each shows in ms (one frame for a still picture). */
interface Fitted { frames: Pixels[]; delays: number[] }

export default defineApplet({
  name: "Picture",
  description: "One picture across its Keys, and another while any of them is down. An animated GIF or WebP plays.",
  places: { keys: { min: 1, max: 15, shape: "block" } },
  settings: {
    picture: { type: "picture", label: "Picture" },
    pressed: { type: "picture", label: "While pressed" },
  },
  async start(ctx) {
    const surface = ctx.surface!; // it always holds a Key
    let rest: Fitted | undefined, pressed: Fitted | undefined;
    let showing: Fitted | undefined; // what is on the Surface now
    let frame = 0, ends = 0; // the frame shown, and when its time is up on the shared clock
    let stopFrames: (() => void) | undefined;

    /** On each frame tick: the next frame once this one's time is up. One frame a tick at most, so none shows for less than a frame. */
    const tick = (now: number) => {
      if (!showing || now < ends) return;
      frame = (frame + 1) % showing.frames.length;
      const delay = showing.delays[frame];
      // Kept to the file's own times; once it has fallen a whole frame behind (delays shorter than a frame), timed from now.
      ends = now < ends + delay ? ends + delay : now + delay;
      surface.show(showing.frames[frame]);
    };

    /** `pressed` while a Key is down (when there is one), else the picture, else nothing. A change starts at the first frame. */
    const update = () => {
      const want = pressed && ctx.keys.some((k) => k.down) ? pressed : rest;
      if (want === showing) return;
      showing = want;
      stopFrames?.();
      stopFrames = undefined;
      if (!want) return surface.clear();
      frame = 0;
      ends = ctx.clock.now() + want.delays[0];
      surface.show(want.frames[0]);
      if (want.frames.length > 1) stopFrames = ctx.frames(tick);
    };

    /**
     * A picture setting fitted to the Surface; undefined when it is not set, or (said once, in the log) cannot be used. One
     * whose frames are too many for the kit is its first frame, said once too.
     */
    const fit = async (name: string, setting: PictureSetting | undefined): Promise<Fitted | undefined> => {
      if (!setting) return undefined;
      try {
        const fitted = await draw.frames(setting.path, surface.width, surface.height);
        if (fitted.firstOnly) ctx.log(`cannot play ${name}: ${fitted.firstOnly}; it shows the first frame`);
        return fitted;
      } catch (e) {
        ctx.log(`cannot use ${name}: ${e instanceof Error ? e.message : String(e)}`);
        return undefined;
      }
    };

    for (const k of ctx.keys) {
      k.on("down", update);
      k.on("up", update);
    }
    [rest, pressed] = await Promise.all([fit("picture", ctx.settings.picture), fit("pressed", ctx.settings.pressed)]);
    update();
  },
});
