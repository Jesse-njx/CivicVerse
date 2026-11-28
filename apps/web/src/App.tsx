import { Component, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import { BASE } from "./lib/basePath";
import { ApiError } from "./lib/api";
import Layout from "./components/Layout";
import Home from "./pages/Home";
import Explore from "./pages/Explore";
import Services, { ServiceDetail } from "./pages/Services";
import Events, { EventDetail } from "./pages/Events";
import Businesses from "./pages/Businesses";
import Report from "./pages/Report";
import Requests, { RequestDetail } from "./pages/Requests";
import Assistant from "./pages/Assistant";
import Admin from "./pages/Admin";
import LiveDemo from "./pages/LiveDemo";
import CouncilReport from "./pages/CouncilReport";
import { NoticeDetail } from "./pages/Notices";

export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      // Reads retry briefly (not on 4xx); writes never retry automatically.
      queries: { retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2, refetchOnWindowFocus: true },
      mutations: { retry: false },
    },
  });
}

const qc = makeQueryClient();

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center" role="alert">
        <h1 className="text-3xl font-semibold text-forest">Something went wrong</h1>
        <p className="mt-2 text-lg text-ink-muted">Please try again.</p>
        <button type="button" onClick={() => window.location.reload()} className="mt-6 rounded-full bg-forest px-6 py-3 font-semibold text-white">Try again</button>
      </div>
    );
  }
}

function NotFound() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-16 text-center">
      <h1 className="text-4xl font-semibold text-forest">Page not found</h1>
      <p className="mt-2 text-lg text-ink-muted">That page does not exist in this demo.</p>
      <Link to="/" className="mt-6 inline-block rounded-full bg-forest px-6 py-3 font-semibold text-white">Back to home</Link>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
    <QueryClientProvider client={qc}>
      <BrowserRouter basename={BASE || undefined}>
        <Routes>
          <Route path="live-demo" element={<LiveDemo />} />
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="explore" element={<Explore />} />
            <Route path="services" element={<Services />} />
            <Route path="services/:id" element={<ServiceDetail />} />
            <Route path="events" element={<Events />} />
            <Route path="events/:id" element={<EventDetail />} />
            <Route path="businesses" element={<Businesses />} />
            <Route path="report" element={<Report />} />
            <Route path="requests" element={<Requests />} />
            <Route path="requests/:id" element={<RequestDetail />} />
            <Route path="assistant" element={<Assistant />} />
            <Route path="admin" element={<Admin />} />
            <Route path="admin/report" element={<CouncilReport />} />
            <Route path="notices/:id" element={<NoticeDetail />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
    </ErrorBoundary>
  );
}
