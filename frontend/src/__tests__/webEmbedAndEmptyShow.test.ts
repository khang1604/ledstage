import { describe, expect, it } from "vitest";
import { createEmptyShowProject } from "../data/demoShow";
import { resolveWebEmbed } from "../features/canvas/webEmbedHelper";

describe("Empty Show Default & Web/YouTube Embed Resolver", () => {
  it("initializes an empty show with zero demo cues and clean default name", () => {
    const empty = createEmptyShowProject();
    expect(empty.name).toBe("Show mới");
    expect(empty.cues).toEqual([]);
    expect(empty.output.active).toBe(false);
  });

  it("converts YouTube watch, youtu.be, shorts, and Google Slides URLs into embed URLs", () => {
    const ytWatch = resolveWebEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ", {
      autoplay: true,
      muted: false
    });
    expect(ytWatch.valid).toBe(true);
    expect(ytWatch.provider).toBe("youtube");
    expect(ytWatch.embedUrl).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&mute=0&rel=0&modestbranding=1&playsinline=1"
    );
    expect(ytWatch.previewThumbnailUrl).toBe(
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"
    );

    const ytShort = resolveWebEmbed("https://youtu.be/abc123XYZ09", {
      autoplay: false,
      muted: true
    });
    expect(ytShort.valid).toBe(true);
    expect(ytShort.embedUrl).toContain("/embed/abc123XYZ09?autoplay=0&mute=1");

    const slides = resolveWebEmbed(
      "https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOp/edit#slide=id.p"
    );
    expect(slides.valid).toBe(true);
    expect(slides.provider).toBe("google-slides");
    expect(slides.embedUrl).toContain("/presentation/d/1AbCdEfGhIjKlMnOp/embed");
  });

  it("rejects dangerous URL schemes and embedded credentials fail-closed", () => {
    expect(resolveWebEmbed("javascript:alert(1)").valid).toBe(false);
    expect(resolveWebEmbed("file:///etc/passwd").valid).toBe(false);
    expect(resolveWebEmbed("data:text/html,<h1>x</h1>").valid).toBe(false);
    expect(resolveWebEmbed("https://user:pass@example.com").valid).toBe(false);
    expect(resolveWebEmbed("").valid).toBe(false);
  });
});
