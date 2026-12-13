//! An independent playback terminal for a browser. Only the USB binding
//! owns the router. The graph holds a Weak back-reference to avoid a cycle.
use super::*;
pub(super) type Router = arc_swap::ArcSwapOption<Route>;
pub(super) struct Route {
    input: Mutex<ChannelInput>,
    pub taps: Vec<Option<Mutex<Tap>>>,
    pub slot: u32,
}
pub(super) fn feed(router: &Router, pcm: &[f32]) {
    if let Some(route) = router.load().as_ref()
        && let Ok(mut input) = route.input.try_lock()
    {
        input.feed(pcm, 2);
    }
}
impl Engine {
    // All allocations, including the denoiser and queues, happen off the
    // audio threads. No USB detach, output restart or Windows preference write.
    pub fn switch_link(&self, slot: u32) -> Response<()> {
        let active = self.active.lock().map_err(err)?;
        let shared = active.as_ref().ok_or("fw.err_stop")?;
        let router = shared.link.upgrade().ok_or("fw.err_selectCable")?;
        if slot == 0 {
            router.store(None);
            return Ok(());
        }
        if router.load().as_ref().is_some_and(|r| r.slot == slot) {
            return Ok(());
        }
        let mix = shared.mix.load();
        let (i, fx) = mix
            .processing
            .channels
            .iter()
            .take(shared.mic)
            .enumerate()
            .find(|(_, c)| c.slot == slot)
            .ok_or("fw.err_channel")?;
        let mut tx = vec![];
        let outputs = shared.health.outputs.lock().map_err(err)?;
        let taps = outputs
            .iter()
            .map(|out| {
                if out.bus == 2 {
                    return None;
                }
                let (_, stats) = out.taps.iter().find(|(index, _)| *index == i)?;
                let (queue, rx) = RingBuffer::new(QUEUE_FRAMES);
                tx.push(Sink {
                    queue,
                    on_demand: out.bus != 0 && out.name != bridge::ENDPOINT,
                    broadcast: out.bus == 1,
                });
                let mut tap = Tap::new(i, rx, 48000. / out.rate as f64, RESERVE);
                tap.stats = stats.clone();
                Some(Mutex::new(tap))
            })
            .collect();
        drop(outputs);
        if tx.is_empty() {
            return Err("fw.err_missingOutput".into());
        }
        let input = ChannelInput {
            i,
            tx,
            shared: shared.clone(),
            proc: Processor::default(),
            voice: Some(crate::voice::Voice::stereo()),
            echo: None,
            renderer: Renderer::new(2, fx.spatial, fx.angle),
            step: 1.,
            phase: 0.,
            last: [0.; 8],
        };
        router.store(Some(Arc::new(Route {
            slot,
            taps,
            input: Mutex::new(input),
        })));
        Ok(())
    }
}
