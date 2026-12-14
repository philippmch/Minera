import { useEffect, useRef, useState } from "react";
import type { ExchangeNet } from "../model-exchange";
import { checkNetSoundness, soundnessVerdict, type SoundnessVerdict } from "../net-soundness";
import { RawJsonDetails } from "./RawJsonDetails";

/**
 * Checks a model read from a file for soundness and says what it found in
 * words: can every case reach the end, does it end cleanly, can every step
 * occur. Runs on its own when `auto` is set, else on a click.
 */
export function SoundnessCheck({ net, auto = false }: { net: ExchangeNet; auto?: boolean }) {
  const [verdict, setVerdict] = useState<SoundnessVerdict | null>(null);
  const [raw, setRaw] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const run = async () => {
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setPending(true); setError(null); setVerdict(null); setRaw(null);
    try {
      const outcome = await checkNetSoundness(net, controller.signal);
      if (request.current !== controller) return;
      setRaw(outcome.raw);
      if (outcome.result) setVerdict(soundnessVerdict(net, outcome.result));
      else setError(outcome.error);
    } catch (cause) {
      if (request.current === controller && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (request.current === controller) { request.current = null; setPending(false); }
    }
  };
  useEffect(() => {
    setVerdict(null); setRaw(null); setError(null);
    if (auto) void run();
    return () => request.current?.abort();
  }, [net, auto]);
  return <section className="panel soundness-check" aria-label="Soundness check">
    <div className="panel-head"><h2>Soundness</h2><span className="panel-meta">Can every case finish, cleanly, with every step possible?</span></div>
    {!verdict && !pending && !error && <button className="btn-open" onClick={() => void run()}>Check soundness</button>}
    {pending && <p role="status">Exploring the model's states… <button className="btn-ghost" onClick={() => { request.current?.abort(); request.current = null; setPending(false); }}>Cancel</button></p>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    {verdict && <div className={`soundness-verdict ${verdict.tone}`} role="status">
      <p><strong>{verdict.headline}</strong></p>
      {verdict.findings.length > 0 && <ul>{verdict.findings.map((finding) => <li key={finding}>{finding}</li>)}</ul>}
    </div>}
    {raw && <RawJsonDetails summary="Full soundness result" text={raw} />}
  </section>;
}
