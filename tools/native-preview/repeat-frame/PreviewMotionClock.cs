// Installed in the OpenSekai screenshot editor assembly.
using System;
using System.Collections.Generic;
using LitMotion;

namespace OpenSekai.EditorTools.Screenshots
{
    // LitMotion 2.0.2 starts a newly created runner at time zero. Reset keeps the
    // runner registered. Recreate the cold session's tick order using reusable storage.
    internal sealed class PreviewMotionClock : IMotionScheduler
    {
        private readonly Dictionary<Type, ManualMotionDispatcher> clocks = new();
        private readonly List<ManualMotionDispatcher> active = new();
        private double time;

        public MotionHandle Schedule<TValue, TOptions, TAdapter>(ref MotionBuilder<TValue, TOptions, TAdapter> builder)
            where TValue : unmanaged
            where TOptions : unmanaged, IMotionOptions
            where TAdapter : unmanaged, IMotionAdapter<TValue, TOptions>
        {
            var key = typeof((TValue, TOptions, TAdapter));
            if (!clocks.TryGetValue(key, out var clock))
            {
                clock = new ManualMotionDispatcher();
                clocks.Add(key, clock);
            }
            if (!active.Contains(clock)) active.Add(clock);
            return clock.Scheduler.Schedule(ref builder);
        }

        public void Update(double step)
        {
            time += step;
            int count = active.Count;
            for (int i = 0; i < count; ++i)
                active[i].Time = time;
        }

        public void Reset()
        {
            foreach (var clock in active) clock.Reset();
            active.Clear();
            time = 0;
        }
    }
}
