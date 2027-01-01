import { useEffect, useState } from "react";
import api, { errorMessage } from "../api/client";
import Modal from "./Modal";
import SignaturePad from "./SignaturePad";
import { Choices, Tracker, label } from "./Cards";
import { peso } from "../utils/constants";
import { useAuth } from "../context/AuthContext";
import RepairPhotoGallery from "./RepairPhotoGallery";
import { compressPhoto } from "../utils/photoCompression";
import {
  enqueueOfflineAction,
  getOfflineActions,
  syncOfflineActions,
} from "../utils/offlineQueue";

const NOTES = ["Customer confirmed", "No answer", "Plumber delayed", "Payment reminder"];
const URL = { new: "/bookings/pending", active: "/bookings/active", mine: "/bookings/plumber/jobs", cash: "/bookings/active" };
const TITLE = { new: "New requests", active: "Jobs in progress", mine: "My jobs", cash: "Waiting for payment" };
const NEXT = { ASSIGNED: "EN_ROUTE", EN_ROUTE: "ARRIVED", ARRIVED: "IN_PROGRESS", IN_PROGRESS: "COMPLETED" };
const REASONS = ["Schedule is full", "Outside our area", "Details are incomplete"];
const PROOF_PHOTOS = [
  ["before", "Photo 1: Before Starting", "Show the area or floor before work begins."],
  ["during", "Photo 2: During Repair / Exposed Pipe", "Show the pipe, repair, or trench."],
  ["finished", "Photo 3: Finished Work & Stopped Water Meter Proof", "Show the finished repair and stopped water meter."],
];
const PHOTO_FIELD = { before: "beforePhotoUrl", during: "duringPhotoUrl", finished: "finishedPhotoUrl" };

export default function JobCards({ mode }) {
  const [jobs, setJobs] = useState([]);
  const [job, setJob] = useState(null);
  const [plumbers, setPlumbers] = useState([]);
  const [addons, setAddons] = useState([]);
  const [changeOrders, setChangeOrders] = useState([]);
  const [paymentSummary, setPaymentSummary] = useState(null);
  const [pick, setPick] = useState({});
  const [pay, setPay] = useState(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [duty, setDuty] = useState("");
  const [offlineCount, setOfflineCount] = useState(0);
  const [queuedPhotos, setQueuedPhotos] = useState({});
  const [queuedExtraJobs, setQueuedExtraJobs] = useState({});
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [extraPhoto, setExtraPhoto] = useState(null);
  const [extraQuantity, setExtraQuantity] = useState("1");
  const [pinInput, setPinInput] = useState("");
  const [approvalLink, setApprovalLink] = useState("");
  const { user } = useAuth();

  const load = () => api.get(URL[mode]).then((r) => {
    const items = mode === "cash" ? r.data.filter((x) => x.status === "COMPLETED") : r.data;
    setJobs(items);
    setJob((current) => current ? items.find((item) => item.id === current.id) || current : null);
  }).catch((e) => setMsg(errorMessage(e)));

  const refreshQueue = async () => {
    const queue = await getOfflineActions(user.id);
    setOfflineCount(queue.length);
  };

  const syncQueue = async () => {
    try {
      const result = await syncOfflineActions(user.id);
      setOfflineCount(result.remaining);
      if (result.synced) {
        setMsg(`${result.synced} saved update${result.synced === 1 ? "" : "s"} sent.`);
        setQueuedPhotos({});
        await load();
        if (result.remaining === 0) setQueuedExtraJobs({});
        if (job) await loadJobDetails(job.id);
      }
    } catch (error) {
      setMsg(`Saved work is waiting to sync: ${errorMessage(error, "Check your connection and try again.")}`);
      await refreshQueue();
    }
  };

  const loadJobDetails = async (bookingId) => {
    const [summary, orders] = await Promise.all([
      api.get(`/protection/bookings/${bookingId}/payment-summary`).then((r) => r.data),
      api.get(`/change-orders/booking/${bookingId}`).then((r) => r.data),
    ]);
    setPaymentSummary(summary);
    setChangeOrders(orders);
    return { summary, orders };
  };

  useEffect(() => {
    load();
    refreshQueue().catch((error) => setMsg(errorMessage(error)));
    if (mode === "new") {
      api.get("/bookings/plumbers/available").then((r) => setPlumbers(r.data)).catch(() => {});
    }
    if (mode === "mine") {
      api.get("/protection/addons").then((r) => setAddons(r.data)).catch((e) => setMsg(errorMessage(e)));
      syncQueue();
      const onOnline = () => {
        setIsOnline(true);
        syncQueue();
      };
      const onOffline = () => setIsOnline(false);
      window.addEventListener("online", onOnline);
      window.addEventListener("offline", onOffline);
      return () => {
        window.removeEventListener("online", onOnline);
        window.removeEventListener("offline", onOffline);
      };
    }
    return undefined;
  }, [mode, user.id]);

  const open = (selected) => {
    setJob(selected);
    setMsg("");
    setPay(null);
    setPaymentSummary(null);
    setChangeOrders([]);
    setExtraPhoto(null);
    setExtraQuantity("1");
    setPinInput("");
    setApprovalLink("");
    setPick({ plumber: selected.plumberProfile?.id });
    if (selected.status === "COMPLETED") {
      api.get(`/payments/bookings/${selected.id}`).then((r) => setPay(r.data)).catch(() => {});
    }
    if (mode === "mine" && ["ARRIVED", "IN_PROGRESS", "COMPLETED"].includes(selected.status)) {
      loadJobDetails(selected.id).catch((error) => setMsg(errorMessage(error)));
    }
  };

  const act = async (fn, done) => {
    setBusy(true);
    setMsg("");
    try {
      await fn();
      await load();
      if (done) setMsg(done);
      else setJob(null);
    } catch (e) {
      setMsg(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const review = (decision) => act(() =>
    api.patch(`/bookings/${job.id}/review`, {
      decision,
      plumberProfileId: pick.plumber,
      rejectionReason: pick.reason,
    })
  );

  const queueStatus = async (status, body) => {
    await enqueueOfflineAction({ kind: "status", userId: user.id, bookingId: job.id, body: { status, ...body } });
    setJob((current) => current ? { ...current, status } : current);
    setJobs((current) => current.map((item) => item.id === job.id ? { ...item, status } : item));
    await refreshQueue();
    setMsg("Saved on this device. It will sync when your connection returns.");
  };

  const changeStatus = async (status) => {
    if (status === "COMPLETED") {
      const missing = PROOF_PHOTOS
        .filter(([slot]) => !job[PHOTO_FIELD[slot]] && !queuedPhotos[job.id]?.[slot])
        .map(([, title]) => title);
      if (missing.length) {
        setMsg(`Add all 3 photos before finishing: ${missing.join(", ")}.`);
        return;
      }
      const pendingOrders = changeOrders.filter((order) => order.status === "PENDING_APPROVAL");
      if (pendingOrders.length) {
        setMsg("Wait for the customer to respond to every extra-work request.");
        return;
      }
      if (queuedExtraJobs[job.id]) {
        setMsg("Wait for the saved extra-work request to sync before finishing.");
        return;
      }
      if (!paymentSummary || paymentSummary.outstanding > 0) {
        setMsg("Record payment for the official total before finishing this job.");
        return;
      }
    }
    const body = status === "IN_PROGRESS" ? { arrivalPin: pinInput.trim() } : {};
    setBusy(true);
    setMsg("");
    try {
      if (!navigator.onLine) {
        await queueStatus(status, body);
        return;
      }
      await api.patch(`/bookings/${job.id}/status`, { status, ...body });
      setPinInput("");
      await load();
      if (status !== "COMPLETED") await loadJobDetails(job.id);
      else setJob(null);
    } catch (error) {
      setMsg(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const uploadProof = async (slot, file) => {
    setBusy(true);
    setMsg("");
    try {
      const compressed = await compressPhoto(file);
      if (!navigator.onLine) {
        await enqueueOfflineAction({ kind: "photo", userId: user.id, bookingId: job.id, slot, file: compressed });
        setQueuedPhotos((current) => ({
          ...current,
          [job.id]: { ...current[job.id], [slot]: true },
        }));
        await refreshQueue();
        setMsg("Photo saved on this device. It will upload when your connection returns.");
        return;
      }
      const form = new FormData();
      form.append("file", compressed);
      const { data } = await api.post(`/uploads/repair-photos/job/${job.id}/${slot}`, form);
      setJob((current) => ({ ...current, [PHOTO_FIELD[slot]]: data.url }));
      setMsg("Photo uploaded.");
    } catch (error) {
      setMsg(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const uploadExtraRequest = async () => {
    const addonId = pick.addon;
    const quantity = Number(extraQuantity);
    if (!addonId || !extraPhoto || !Number.isFinite(quantity) || quantity <= 0) {
      setMsg("Choose an extra task, enter its quantity, and add one photo.");
      return;
    }
    setBusy(true);
    setMsg("");
    try {
      const compressed = await compressPhoto(extraPhoto);
      if (!navigator.onLine) {
        await enqueueOfflineAction({
          kind: "change-order",
          userId: user.id,
          bookingId: job.id,
          serviceAddonId: addonId,
          quantity,
          file: compressed,
        });
        setQueuedExtraJobs((current) => ({ ...current, [job.id]: true }));
        await refreshQueue();
        setMsg("Extra-work request saved. It will be sent to the customer when your connection returns.");
        setExtraPhoto(null);
        return;
      }
      const form = new FormData();
      form.append("file", compressed);
      const { data: photo } = await api.post(
        `/uploads/repair-photos/job/${job.id}/extra-work`,
        form
      );
      const { data } = await api.post("/change-orders", {
        bookingId: job.id,
        serviceAddonId: addonId,
        quantity,
        photoUrl: photo.url,
      });
      setApprovalLink(data.approvalUrl);
      setMsg(data.notificationWarning || "Request saved. Wait for the customer’s response before starting extra work.");
      setExtraPhoto(null);
      setChangeOrders((current) => [data.changeOrder, ...current]);
    } catch (error) {
      setMsg(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const copyApprovalLink = async () => {
    try {
      await navigator.clipboard.writeText(approvalLink);
      setMsg("Approval link copied. Send it to the customer.");
    } catch {
      setMsg("Could not copy the link here. Open it and use your phone’s Share option.");
    }
  };

  const saveCashPayment = async (signatureFile) => {
    if (!navigator.onLine) {
      setMsg("Reconnect before recording the cash payment and customer signature.");
      return;
    }
    setBusy(true);
    setMsg("");
    try {
      const form = new FormData();
      form.append("file", signatureFile);
      await api.post(`/uploads/repair-photos/job/${job.id}/signature`, form);
      const { data } = await api.post(`/protection/bookings/${job.id}/payment`, { method: "CASH" });
      const { data: summary } = await api.get(`/protection/bookings/${job.id}/payment-summary`);
      setPaymentSummary(summary);
      setMsg(`Cash payment of ${peso(data.amount)} recorded with customer signature.`);
    } catch (error) {
      setMsg(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const Button = ({ children, ...props }) => (
    <button className="btn btn-primary" disabled={busy} {...props}>{children}</button>
  );

  return (
    <>
      <h2>{TITLE[mode]} ({jobs.length})</h2>
      {mode === "mine" && <>
        <h4>Am I available today?</h4>
        <Choices
          options={[["AVAILABLE", "On duty"], ["OFF_DUTY", "Off duty"]]}
          value={duty}
          onPick={(value) => api.patch(`/staff/plumber-profile/${user.id}`, { availability: value })
            .then(() => setDuty(value))
            .catch((error) => setMsg(errorMessage(error)))}
        />
        {!isOnline && <p className="alert alert-warn">Offline mode: photos and job updates will sync when you reconnect.</p>}
        {offlineCount > 0 && (
          <p className="alert alert-info">
            {offlineCount} saved item{offlineCount === 1 ? "" : "s"} waiting to sync.
            {isOnline && <button type="button" className="linkish" onClick={syncQueue}>Sync now</button>}
          </p>
        )}
      </>}
      {msg && !job && <p className="alert alert-warn">{msg}</p>}
      <div className="choices big">
        {jobs.map((item) => (
          <button key={item.id} className={`choice ${item.isEmergency ? "urgent" : ""}`} onClick={() => open(item)}>
            <b>{item.isEmergency && "URGENT · "}{item.customer.fullName}</b>
            <span>{item.assessmentForm?.issueType || item.serviceCategory?.name}</span>
            <span>{item.scheduledDate?.slice(0, 10)} · {item.scheduledTimeWindow}</span>
            <span>{label(item.status)}</span>
          </button>
        ))}
      </div>
      {!jobs.length && <p>Nothing here right now.</p>}

      <Modal open={!!job} title={job?.customer.fullName || ""} onClose={() => setJob(null)}>
        {job && <>
          {msg && <p className="alert alert-warn">{msg}</p>}
          <Tracker status={job.status} />
          <p>{job.serviceAddress}<br />{job.customer.phone && <a href={`tel:${job.customer.phone}`}>Call {job.customer.phone}</a>}</p>
          <RepairPhotoGallery photoUrls={job.assessmentForm?.photoUrls} title="Customer repair photos" />

          {mode === "new" && <>
            <h4>Choose a plumber</h4>
            <Choices options={plumbers.map((plumber) => [plumber.id, plumber.user.fullName, plumber.availability === "BUSY" ? "Busy" : "Available"])} value={pick.plumber} onPick={(value) => setPick({ ...pick, plumber: value })} />
            <Button disabled={!pick.plumber} onClick={() => review("APPROVE")}>Approve and assign</Button>
            <h4>Or decline because</h4>
            <Choices options={REASONS} value={pick.reason} onPick={(value) => setPick({ ...pick, reason: value })} />
            <Button disabled={!pick.reason} onClick={() => review("REJECT")}>Decline</Button>
          </>}

          {NEXT[job.status] && ["active", "mine"].includes(mode)
            && !(NEXT[job.status] === "COMPLETED" && mode !== "mine")
            && !(mode === "mine" && job.status === "IN_PROGRESS")
            && job.status !== "ARRIVED" && (
              <Button onClick={() => changeStatus(NEXT[job.status])}>
                {NEXT[job.status] === "COMPLETED" ? "Mark Job Complete" : `Mark as “${label(NEXT[job.status])}”`}
              </Button>
            )}

          {mode === "mine" && job.status === "ARRIVED" && <>
            <div className="field">
              <label htmlFor="arrival-pin">Enter the customer’s 4-digit arrival PIN to start</label>
              <input id="arrival-pin" inputMode="numeric" autoComplete="one-time-code" maxLength={4} value={pinInput} onChange={(event) => setPinInput(event.target.value.replace(/\D/g, ""))} />
            </div>
            <Button disabled={pinInput.length !== 4} onClick={() => changeStatus("IN_PROGRESS")}>Start job</Button>
          </>}

          {mode === "mine" && ["ARRIVED", "IN_PROGRESS"].includes(job.status) && <>
            <section className="field-panel">
              <h3>Request Extra Work (Concrete / Digging)</h3>
              <p>Choose the task, enter the amount, take one photo, and send it for approval. Wait for the customer before starting extra work.</p>
              <div className="field">
                <label htmlFor="extra-addon">Extra task</label>
                <select id="extra-addon" value={pick.addon || ""} onChange={(event) => setPick({ ...pick, addon: event.target.value })}>
                  <option value="">Choose a task</option>
                  {addons.map((addon) => (
                    <option key={addon.id} value={addon.id}>
                      {addon.name} · {peso(addon.unitPrice)} per {addon.unit} · {Math.round(Number(addon.commissionRate) * 100)}% plumber share
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="extra-quantity">Quantity</label>
                <input id="extra-quantity" type="number" min="0.01" step="0.01" value={extraQuantity} onChange={(event) => setExtraQuantity(event.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="extra-photo">One photo showing why it is needed</label>
                <input id="extra-photo" type="file" accept="image/*" capture="environment" onChange={(event) => setExtraPhoto(event.target.files?.[0] || null)} />
              </div>
              <Button disabled={!addons.length || !pick.addon || !extraPhoto} onClick={uploadExtraRequest}>Send to Customer</Button>
              {!addons.length && <p className="muted small">Your manager has not set up extra-work prices yet.</p>}
              {approvalLink && (
                <div className="alert alert-info">
                  <b>Customer approval link</b>
                  <p><a href={approvalLink} target="_blank" rel="noreferrer">Open approval page</a></p>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={copyApprovalLink}>Copy link to share</button>
                </div>
              )}
            </section>

            {changeOrders.length > 0 && (
              <section className="field-panel">
                <h3>Extra-work requests</h3>
                {changeOrders.map((order) => (
                  <p key={order.id}>{order.reason} · {peso(order.additionalCost)} · {label(order.status)}</p>
                ))}
              </section>
            )}
          </>}

          {mode === "mine" && job.status === "IN_PROGRESS" && <>
            <section className="field-panel">
              <h3>Before you finish: 3 required photos</h3>
              {PROOF_PHOTOS.map(([slot, title, help]) => {
                const saved = job[PHOTO_FIELD[slot]];
                const queued = queuedPhotos[job.id]?.[slot];
                return (
                  <div className="proof-photo-row" key={slot}>
                    <label htmlFor={`proof-${slot}`}><b>{title}</b><span>{help}</span></label>
                    {(saved || queued) && <span className="pill pill-approved">{queued ? "Saved offline" : "Uploaded"}</span>}
                    <input id={`proof-${slot}`} type="file" accept="image/*" capture="environment" onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) uploadProof(slot, file);
                    }} />
                  </div>
                );
              })}
              <p className="muted small">The customer must also record a payment or submit a transfer reference before the job can be closed.</p>
            </section>

            {paymentSummary && paymentSummary.outstanding > 0 && (
              <section className="field-panel">
                <h3>Cash payment</h3>
                <p>Amount due: <b>{peso(paymentSummary.outstanding)}</b></p>
                <SignaturePad onSave={saveCashPayment} busy={busy} />
              </section>
            )}
            {paymentSummary?.pendingSubmission && (
              <p className="alert alert-info">A customer transfer reference is waiting for company verification.</p>
            )}

            <Button
              disabled={
                PROOF_PHOTOS.some(([slot]) => !job[PHOTO_FIELD[slot]] && !queuedPhotos[job.id]?.[slot])
                || !paymentSummary
                || paymentSummary.outstanding > 0
                || changeOrders.some((order) => order.status === "PENDING_APPROVAL")
                || queuedExtraJobs[job.id]
              }
              onClick={() => changeStatus("COMPLETED")}
            >Mark Job Complete</Button>
          </>}

          {mode === "active" && user.role === "OPERATOR" && <>
            <h4>Record a call (tap the result)</h4>
            <Choices options={NOTES} onPick={(value) => act(() => api.post(`/bookings/${job.id}/call-log`, { channel: "CALL", notes: value }), "Call recorded.")} />
          </>}
          {pay && !pay.balancePaid && pay.outstandingBalance > 0 && job.cashSignatureUrl && (
            <Button onClick={() => window.confirm("Was the signed cash amount received?") && act(() => api.post(`/payments/bookings/${job.id}/mark-cash`))}>
              Record signed cash ({peso(pay.outstandingBalance)})
            </Button>
          )}
          {pay && !pay.balancePaid && pay.outstandingBalance > 0 && !job.cashSignatureUrl && (
            <p className="alert alert-warn">The customer’s signature is required before cash can be recorded. Ask the assigned plumber to collect it on the job screen.</p>
          )}
        </>}
      </Modal>
    </>
  );
}
