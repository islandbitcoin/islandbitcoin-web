// The music clock shared by the sound module and the film. sound.ts, loaded only once the
// visitor turns sound on, publishes each recorded track it is playing; the film reads it to
// keep its players on the beat. With sound off nothing is published and the film keeps time
// itself at the same tempo.

export interface Track {
  /** Seconds into the track, as its audio element reports them. */
  time(): number;
  /** True while the track is playing and audible. */
  playing(): boolean;
}

const tracks = new Map<string, Track>();

export const music = {
  get(name: string): Track | undefined {
    return tracks.get(name);
  },
  set(name: string, track: Track | null) {
    if (track) tracks.set(name, track);
    else tracks.delete(name);
  },
};

/** Film windows for the recorded tracks: [fade in starts, fully in, fully out, faded out]. */
export const TRACK_WINDOWS = {
  // One Love Bitcoin's intro theme, under the real logo footage (owner, round 5).
  olb: [4.86, 4.96, 5.3, 5.42],
  // The panyard's steel pan calypso.
  calypso: [6.5, 6.66, 7.34, 7.5],
} as const;
