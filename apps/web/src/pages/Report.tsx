import { useEffect, useMemo, useRef, useState } from "react";
import { withBase } from "../lib/basePath";
import { Link, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation } from "@tanstack/react-query";
import type { Map as MLMap } from "maplibre-gl";
import clsx from "clsx";
import { Camera, Check, Crosshair, ImageOff, LocateFixed, ShieldCheck, Sparkles, Upload } from "lucide-react";
import { api, ApiError, errorMessage, paneUrl, TOWN, uploadWithProgress } from "../lib/api";
import { demoSignal } from "../lib/demo";
import { ISSUE_CATEGORIES, newKey } from "../lib/format";
import { roleOf, useSession } from "../lib/session";
import { usePlaces } from "../lib/queries";
import { useUI } from "../state/ui";
import TownMap from "../components/TownMap";
import DemoLogin from "../components/DemoLogin";
import { Badge, Button, Notice, Spinner, StatusBadge } from "../components/ui";

const BOUNDS = { minLon: -80.575, minLat: 43.505, maxLon: -80.535, maxLat: 43.556 };
const MAX_BYTES = 8 * 1024 * 1024;

interface Attachment { id: string; url: string; width: number; height: number; size: number; mime: string }
interface Suggestion {
  suggested_category: string; short_summary: string; suggested_priority: string; rationale: string; source: string;
  ai_status?: string; ai_note?: string | null; answered_by?: { kind: string; model: string | null };
}
interface AITry { status: "pending" | "done" | "failed"; startedAt: number; finishedAt?: number; result?: Suggestion; error?: string }

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  return <>{Math.max(0, Math.round((now - since) / 1000))}s</>;
}

const schema = z.object({
  category: z.enum(["roads", "lighting", "waste", "parks", "accessibility", "other"], { errorMap: () => ({ message: "Choose a category" }) }),
  description: z.string().trim().min(10, "Please describe the problem in at least 10 characters").max(2000, "Keep it under 2000 characters"),
  privacy: z.literal(true, { errorMap: () => ({ message: "Please confirm you have checked for personal information" }) }),
  consent: z.literal(true, { errorMap: () => ({ message: "Please confirm you understand this is a demo" }) }),
});
type FormValues = z.infer<typeof schema>;

function Steps({ step }: { step: number }) {
  const labels = ["Photo", "Location", "Details & confirm"];
  return (
    <ol className="mb-5 grid grid-cols-3 gap-1.5 sm:mb-8 sm:gap-2" aria-label="Progress">
      {labels.map((l, i) => (
        <li key={l} aria-current={step === i ? "step" : undefined}
          className={clsx("flex min-w-0 flex-col items-center gap-1 rounded-2xl border px-1.5 py-2 text-center text-sm font-semibold sm:flex-row sm:gap-2 sm:px-3 sm:py-3 sm:text-left sm:text-base", step === i ? "border-forest bg-forest text-white" : i < step ? "border-forest/30 bg-forest-50 text-forest" : "border-line bg-paper text-ink-muted")}>
          <span className={clsx("grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm", step === i ? "bg-cream text-forest" : i < step ? "bg-forest text-white" : "bg-sand")}>
            {i < step ? <Check className="h-4 w-4" aria-hidden /> : i + 1}
          </span>
          <span className="max-w-full truncate">{l}</span>
        </li>
      ))}
    </ol>
  );
}

export default function Report() {
  const session = useSession();
  const role = roleOf(session.data);
  const [sp] = useSearchParams();
  const draft = useUI((s) => s.reportDraft);
  const setDraft = useUI((s) => s.setReportDraft);
  const [step, setStepRaw] = useState(0);
  const setStep = (n: number) => {
    setStepRaw(n);
    demoSignal({ type: "report_step", step: n });
    window.scrollTo(0, 0);
  };
  const [att, setAtt] = useState<Attachment | null>(null);
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const initialPin = sp.get("lat") && sp.get("lon") ? { lat: Number(sp.get("lat")), lon: Number(sp.get("lon")) } : null;
  const [pin, setPin] = useState<{ lat: number; lon: number } | null>(initialPin);
  const [pinSource, setPinSource] = useState<"pin" | "gps">("pin");
  const [gpsMsg, setGpsMsg] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [useAI, setUseAI] = useState(false);
  const idemKey = useRef(newKey());
  const mapRef = useRef<MLMap | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const places = usePlaces({ includeBusinesses: true });

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { category: (draft?.category as FormValues["category"]) ?? undefined, description: draft?.description ?? "" },
  });
  useEffect(() => {
    if (draft) form.reset({ category: draft.category as FormValues["category"], description: draft.description ?? "" });
  }, [draft, form]);

  const nearest = useMemo(() => {
    if (!pin || !places.data) return null;
    let best: { name: string; d: number } | null = null;
    for (const p of places.data.items) {
      if (!p.location) continue;
      const d = Math.hypot((p.location.lat - pin.lat) * 111_000, (p.location.lon - pin.lon) * 80_500);
      if (!best || d < best.d) best = { name: p.name, d };
    }
    return best;
  }, [pin, places.data]);

  const upload = async (file: File | Blob, name: string) => {
    setUploadErr(null);
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return setUploadErr("Please choose a JPEG, PNG or WebP photo.");
    if (file.size > MAX_BYTES) return setUploadErr("That photo is larger than 8 MB.");
    setLocalPreview(URL.createObjectURL(file));
    const fd = new FormData();
    fd.append("file", file, name);
    setProgress(0);
    try {
      const res = await uploadWithProgress<Attachment>(`/api/v1/issues/attachments?town_id=${TOWN}`, fd, setProgress);
      setAtt(res);
      demoSignal({ type: "upload" });
    } catch (e) {
      setUploadErr(errorMessage(e));
      setLocalPreview(null);
    } finally {
      setProgress(null);
    }
  };
  const useSample = async () => {
    const r = await fetch("/demo/sample-streetlight.jpg");
    const b = await r.blob();
    await upload(new File([b], "sample-streetlight.jpg", { type: "image/jpeg" }), "sample-streetlight.jpg");
  };

  const gps = () => {
    if (!navigator.geolocation) return setGpsMsg("Location is not available in this browser - please tap the map.");
    setGpsMsg("Requesting your location once…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude: lat, longitude: lon, accuracy } = pos.coords;
        if (lat < BOUNDS.minLat || lat > BOUNDS.maxLat || lon < BOUNDS.minLon || lon > BOUNDS.maxLon)
          return setGpsMsg("Your location is outside the St. Jacobs demo area - please tap the map instead.");
        if (accuracy > 100) return setGpsMsg(`Location accuracy is about ${Math.round(accuracy)} m - too rough. Please adjust the pin on the map.`);
        setPin({ lat, lon });
        setPinSource("gps");
        setGpsMsg(`Location found (±${Math.round(accuracy)} m). Drag the pin to correct it.`);
      },
      () => setGpsMsg("Location permission not given - please tap the map to place the pin."),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  };

  const [aiTry, setAiTry] = useState<AITry | null>(null);
  // Keyword rules answer at once; the optional AI suggestion runs in the background and never blocks Submit.
  const classify = useMutation({
    mutationFn: (description: string) => api<Suggestion>("/api/v1/issues/drafts/classify", { json: { description, use_ai: false, attachment_id: att?.id } }),
    onSuccess: (s, description) => {
      setSuggestion(s);
      if (!form.getValues("category")) form.setValue("category", s.suggested_category as FormValues["category"], { shouldValidate: true });
      if (!useAI) return;
      const startedAt = Date.now();
      setAiTry({ status: "pending", startedAt });
      api<Suggestion>("/api/v1/issues/drafts/classify", { json: { description, use_ai: true, attachment_id: att?.id } })
        .then((r) => setAiTry(r.source === "ai"
          ? { status: "done", startedAt, finishedAt: Date.now(), result: r }
          : { status: "failed", startedAt, finishedAt: Date.now(), error: r.ai_note ?? "The model did not answer." }))
        .catch((e) => setAiTry({ status: "failed", startedAt, finishedAt: Date.now(), error: errorMessage(e) }));
    },
  });

  const submit = useMutation({
    mutationFn: (v: FormValues) => api<{ id: string; public_ref: string; status: string; version: number }>("/api/v1/issues", {
      json: {
        town_id: TOWN, description: v.description, category: v.category, consent_ack: v.consent,
        location: { lat: pin!.lat, lon: pin!.lon, source: pinSource }, attachment_ids: att ? [att.id] : [],
        suggestion: suggestion ? { ...suggestion } : null,
      },
      idempotencyKey: idemKey.current,
    }),
    onSuccess: (r) => {
      setDraft(null);
      demoSignal({ type: "issue_created", id: r.id, ref: r.public_ref });
    },
  });

  if (session.isLoading) return <div className="mx-auto max-w-3xl px-4 py-10"><Spinner /></div>;

  if (role === "visitor" || role === "staff" || role === "admin") {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10">
        <h1 className="text-4xl font-semibold text-forest">Report a non-emergency issue</h1>
        <p className="mt-2 text-lg text-ink-muted">Potholes, street lights, litter, park damage or blocked sidewalks. For emergencies call 9-1-1.</p>
        <div className="mt-6 rounded-[2rem] border border-line bg-paper p-6">
          <DemoLogin only={["resident_a", "resident_b"]} title={role === "visitor" ? "Choose a sample resident to report" : "Reports are made by residents - switch to a sample resident"} />
        </div>
      </div>
    );
  }

  if (submit.isSuccess) {
    const r = submit.data;
    return (
      <div className="mx-auto max-w-2xl px-4 py-14 text-center">
        <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-forest text-white"><Check className="h-8 w-8" aria-hidden /></div>
        <h1 className="mt-5 text-4xl font-semibold text-forest">Request received</h1>
        <p className="mt-2 text-lg">Your reference is <strong className="font-mono text-2xl" data-testid="issue-ref">{r.public_ref}</strong></p>
        <div className="mt-3 flex justify-center"><StatusBadge status={r.status} /></div>
        <p className="mt-4 text-ink-muted">It is now in the demo staff queue. This page and My Requests update live as staff work on it.</p>
        <Notice tone="demo">Demo portal - not sent to municipal authorities. To report this for real, use the Township's Report It page.</Notice>
        <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
          <Link to={`/requests/${r.id}`} className="rounded-full bg-forest px-6 py-3 font-semibold text-white">Track this request</Link>
          <button type="button" className="rounded-full border border-line px-6 py-3 font-semibold" onClick={() => window.location.assign(withBase("/report"))}>Report another</button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:py-10">
      <h1 className="text-3xl font-semibold text-forest sm:text-4xl">Report a non-emergency issue</h1>
      <p className="mt-2 text-ink-muted sm:text-lg">Three short steps. For anything dangerous or urgent, call 9-1-1.</p>
      {draft?.source === "assistant" && <div className="mt-4"><Notice>The assistant prefilled a draft. Review everything - nothing is sent until you press Submit.</Notice></div>}
      <div className="mt-4 sm:mt-6"><Steps step={step} /></div>

      {step === 0 && (
        <section aria-labelledby="s1" className="rounded-[1.5rem] border border-line bg-paper p-4 sm:rounded-[2rem] sm:p-6">
          <h2 id="s1" className="text-xl font-semibold sm:text-2xl">1. Add a photo (optional)</h2>
          <p className="mt-1 text-ink-muted">JPEG, PNG or WebP up to 8 MB. Location and camera data (EXIF) are removed by the server. Only you and authorised staff can see it.</p>
          <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-2">
            <div className="flex flex-col gap-3">
              {/* capture="environment": on a phone this opens the rear camera directly; desktops show a file picker. */}
              <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="sr-only" id="photo-camera"
                data-testid="photo-camera"
                onChange={(e) => e.target.files?.[0] && upload(e.target.files[0], e.target.files[0].name)} />
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" id="photo-input"
                onChange={(e) => e.target.files?.[0] && upload(e.target.files[0], e.target.files[0].name)} />
              <label htmlFor="photo-camera" className="flex min-h-14 cursor-pointer items-center justify-center gap-3 rounded-2xl bg-forest px-4 py-4 text-lg font-bold text-white hover:bg-forest-600 focus-within:ring-4 focus-within:ring-lake/40">
                <Camera className="h-6 w-6" aria-hidden /> Take a photo
              </label>
              <label htmlFor="photo-input" className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-line bg-cream p-4 text-center hover:border-forest focus-within:border-forest sm:p-6">
                <span className="flex items-center gap-2 font-bold"><Upload className="h-5 w-5 text-forest" aria-hidden /> Choose from your photos</span>
                <span className="text-sm text-ink-muted">Avoid faces and licence plates</span>
              </label>
              <Button variant="secondary" onClick={useSample} data-testid="use-sample-photo"><Upload className="h-4 w-4" aria-hidden /> Use the sample street-light photo</Button>
              <p className="text-xs text-ink-muted">Sample photo: damaged street light in Rotterdam (not St. Jacobs) by Donald Trung, CC BY-SA 4.0, Wikimedia Commons.</p>
            </div>
            <div className="grid min-h-40 place-items-center overflow-hidden rounded-2xl bg-sand sm:min-h-56">
              {progress !== null && (
                <div className="w-3/4" role="status">
                  <p className="mb-2 text-sm font-semibold">Uploading and removing metadata… {progress}%</p>
                  <div className="h-2 rounded-full bg-line"><div className="h-2 rounded-full bg-forest transition-all" style={{ width: `${progress}%` }} /></div>
                </div>
              )}
              {progress === null && att && (
                <figure className="w-full">
                  <img src={paneUrl(att.url)} alt="Your uploaded photo (metadata removed)" className="max-h-72 w-full object-contain" />
                  <figcaption className="flex items-center gap-1 bg-forest-50 px-3 py-1.5 text-sm text-forest"><ShieldCheck className="h-4 w-4" aria-hidden /> Re-encoded by the server: EXIF/GPS removed · {att.width}×{att.height}</figcaption>
                </figure>
              )}
              {progress === null && !att && localPreview && <img src={localPreview} alt="Selected photo preview" className="max-h-72 object-contain" />}
              {progress === null && !att && !localPreview && <span className="flex items-center gap-2 text-ink-muted"><ImageOff className="h-5 w-5" aria-hidden /> No photo yet</span>}
            </div>
          </div>
          {uploadErr && <p role="alert" className="mt-3 font-semibold text-alert">{uploadErr}</p>}
          <p className="mt-4 text-sm text-ink-muted">The photo is not analysed automatically: the AI model available to this demo reads text only. You pick the category, with an optional suggestion from your description in step 3.</p>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            {!att && <Button variant="ghost" onClick={() => setStep(1)}>Skip photo</Button>}
            <Button onClick={() => setStep(1)} disabled={progress !== null} className="w-full sm:w-auto">Next: location</Button>
          </div>
        </section>
      )}

      {step === 1 && (
        <section aria-labelledby="s2" className="rounded-[1.5rem] border border-line bg-paper p-4 sm:rounded-[2rem] sm:p-6">
          <h2 id="s2" className="text-xl font-semibold sm:text-2xl">2. Where is it?</h2>
          <p className="mt-1 text-ink-muted">Tap the map to drop a pin, drag it to adjust, or move the map with the keyboard and use “Pin at map centre”. Use a public spot (street, park) - not a private address.</p>
          <div className="relative mt-4 h-[320px] overflow-hidden rounded-2xl border border-line sm:h-[420px]">
            <TownMap variant="picker" pin={pin} onPin={(p) => { setPin(p); setPinSource("pin"); }} onReady={(m) => (mapRef.current = m)}
              className="h-full w-full" ariaLabel="Location picker map. Pan with arrow keys after focusing the map, then use Pin at map centre." />
            <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-forest/50" aria-hidden><Crosshair className="h-8 w-8" /></div>
          </div>
          <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-2 sm:flex sm:flex-wrap">
            <Button variant="secondary" onClick={() => { const c = mapRef.current?.getCenter(); setPin(c ? { lat: c.lat, lon: c.lng } : { lat: 43.5392, lon: -80.5536 }); setPinSource("pin"); }}>
              <Crosshair className="h-4 w-4" aria-hidden /> Pin at map centre
            </Button>
            <Button variant="secondary" onClick={gps}><LocateFixed className="h-4 w-4" aria-hidden /> Use my location once</Button>
          </div>
          {gpsMsg && <p className="mt-2 text-sm text-ink-muted" role="status">{gpsMsg}</p>}
          <p className="mt-3" aria-live="polite">
            {pin ? <>Pinned at <span className="font-mono">{pin.lat.toFixed(5)}, {pin.lon.toFixed(5)}</span>{nearest && nearest.d < 400 ? <> · near <strong>{nearest.name}</strong></> : null} <Badge tone="neutral">{pinSource === "gps" ? "from GPS" : "map pin"}</Badge></> : <span className="font-semibold text-gold-700">No pin yet.</span>}
          </p>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <Button variant="ghost" onClick={() => setStep(0)}>Back</Button>
            <Button onClick={() => setStep(2)} disabled={!pin} data-testid="to-details" className="w-full sm:w-auto">Next: details</Button>
          </div>
        </section>
      )}

      {step === 2 && (
        <form aria-labelledby="s3" className="rounded-[1.5rem] border border-line bg-paper p-4 sm:rounded-[2rem] sm:p-6" onSubmit={form.handleSubmit((v) => submit.mutate(v))} noValidate>
          <h2 id="s3" className="text-xl font-semibold sm:text-2xl">3. Describe it and confirm</h2>
          <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[minmax(0,1fr)_280px]">
            <div className="space-y-5">
              <div>
                <label htmlFor="desc" className="block font-bold">What is the problem?</label>
                <textarea id="desc" rows={5} {...form.register("description")} aria-invalid={!!form.formState.errors.description}
                  aria-describedby="desc-help desc-err" className="mt-1 w-full rounded-2xl border border-line bg-cream px-4 py-3" placeholder="e.g. The street light outside the theatre has been out for three nights." />
                <p id="desc-help" className="text-sm text-ink-muted">Do not include names, phone numbers, licence plates or private addresses.</p>
                {form.formState.errors.description && <p id="desc-err" role="alert" className="font-semibold text-alert">{form.formState.errors.description.message}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <Button type="button" size="sm" variant="secondary" disabled={classify.isPending || aiTry?.status === "pending" || form.watch("description").trim().length < 3}
                    title={form.watch("description").trim().length < 3 ? "Type a few words first" : undefined}
                    onClick={() => classify.mutate(form.getValues("description"))}>
                    <Sparkles className="h-4 w-4" aria-hidden /> {classify.isPending ? "Suggesting…" : "Suggest a category"}
                  </Button>
                  <label className="inline-flex items-center gap-1.5 text-sm"><input type="checkbox" className="accent-forest" checked={useAI} onChange={(e) => setUseAI(e.target.checked)} /> also ask the AI model (text only; runs in the background)</label>
                </div>
                {classify.isError && <p className="mt-1 text-sm text-alert">{errorMessage(classify.error)}</p>}
                {suggestion && (
                  <div className="mt-3 rounded-2xl bg-lake-50 p-3 text-sm text-lake-700" data-testid="suggestion">
                    <p><strong>Suggested:</strong> {ISSUE_CATEGORIES.find((c) => c.value === suggestion.suggested_category)?.label} · priority “{suggestion.suggested_priority}” <Badge tone="neutral">{suggestion.source === "ai" ? "AI suggestion" : "keyword rules"}</Badge></p>
                    <p className="mt-1">{suggestion.rationale}</p>
                    <p className="mt-1 text-xs">A suggestion for sorting only - not an official assessment. You can change the category; staff decide the final category and priority.</p>
                  </div>
                )}
                {aiTry?.status === "pending" && (
                  <p className="mt-2 flex items-center gap-2 text-sm text-lake-700" role="status" data-testid="ai-suggest-pending">
                    <Sparkles className="h-4 w-4 animate-pulse" aria-hidden /> Asking the AI model… <Elapsed since={aiTry.startedAt} />. You can submit without waiting.
                  </p>
                )}
                {aiTry?.status === "failed" && (
                  <p className="mt-2 text-sm text-ink-muted">AI model did not answer{aiTry.finishedAt ? ` (after ${Math.round((aiTry.finishedAt - aiTry.startedAt) / 1000)}s)` : ""}: {aiTry.error} The keyword suggestion stands.</p>
                )}
                {aiTry?.status === "done" && aiTry.result && (
                  <div className="mt-2 rounded-2xl border border-lake/30 bg-paper p-3 text-sm" data-testid="ai-suggestion">
                    <p><strong>AI suggestion</strong> ({aiTry.result.answered_by?.kind === "fallback" ? "fallback model" : "model"} {aiTry.result.answered_by?.model}):{" "}
                      {ISSUE_CATEGORIES.find((c) => c.value === aiTry.result!.suggested_category)?.label} · priority “{aiTry.result.suggested_priority}”</p>
                    <p className="mt-1 text-ink-muted">{aiTry.result.rationale}</p>
                    {aiTry.result.ai_note && <p className="mt-1 text-xs text-ink-muted">{aiTry.result.ai_note}</p>}
                    <Button type="button" size="sm" variant="secondary" className="mt-2"
                      onClick={() => { setSuggestion(aiTry.result!); form.setValue("category", aiTry.result!.suggested_category as FormValues["category"], { shouldValidate: true }); }}>
                      Use this category
                    </Button>
                  </div>
                )}
              </div>
              <fieldset>
                <legend className="font-bold">Category</legend>
                <div className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
                  {ISSUE_CATEGORIES.map((c) => (
                    <label key={c.value} className={clsx("flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2.5", form.watch("category") === c.value ? "border-forest bg-forest-50" : "border-line")}>
                      <input type="radio" value={c.value} {...form.register("category")} className="accent-forest" /> {c.label}
                    </label>
                  ))}
                </div>
                {form.formState.errors.category && <p role="alert" className="font-semibold text-alert">{form.formState.errors.category.message}</p>}
              </fieldset>
              <div className="space-y-2 rounded-2xl bg-cream p-4">
                <label className="flex items-start gap-2"><input type="checkbox" {...form.register("privacy")} className="mt-1 h-5 w-5 accent-forest" />
                  <span>I checked that my description and photo don't show names, faces, licence plates or a private address.</span></label>
                {form.formState.errors.privacy && <p role="alert" className="text-sm font-semibold text-alert">{form.formState.errors.privacy.message}</p>}
                <label className="flex items-start gap-2"><input type="checkbox" {...form.register("consent")} className="mt-1 h-5 w-5 accent-forest" />
                  <span><strong>Demo portal - not sent to municipal authorities.</strong> I understand this request stays in the CivicVerse demo and is not a real report to the Township.</span></label>
                {form.formState.errors.consent && <p role="alert" className="text-sm font-semibold text-alert">{form.formState.errors.consent.message}</p>}
              </div>
            </div>
            <aside className="space-y-3 rounded-2xl border border-line bg-cream p-4 text-sm" aria-label="Review">
              <p className="font-bold">Review</p>
              {att ? <img src={paneUrl(att.url)} alt="Attached photo" className="h-32 w-full rounded-xl object-cover" /> : <p className="text-ink-muted">No photo</p>}
              <p>Location: {pin ? <span className="font-mono">{pin.lat.toFixed(5)}, {pin.lon.toFixed(5)}</span> : "-"}{nearest && nearest.d < 400 ? ` (near ${nearest.name})` : ""}</p>
              <p>Visible to: you and authorised demo staff.</p>
              <Button type="button" size="sm" variant="ghost" onClick={() => setStep(1)}>Change location</Button>
            </aside>
          </div>
          {submit.isError && (
            <p role="alert" className="mt-4 rounded-xl bg-alert-50 p-3 font-semibold text-alert">
              {errorMessage(submit.error)} {submit.error instanceof ApiError && submit.error.status >= 500 ? "Please try again." : ""}
            </p>
          )}
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <Button type="button" variant="ghost" onClick={() => setStep(1)}>Back</Button>
            <Button type="submit" size="lg" disabled={submit.isPending} data-testid="submit-issue" className="w-full sm:w-auto">{submit.isPending ? "Submitting…" : "Submit request"}</Button>
          </div>
        </form>
      )}
    </div>
  );
}
