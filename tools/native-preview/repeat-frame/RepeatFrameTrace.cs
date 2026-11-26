// Install in the Unity screenshot editor assembly alongside ScreenshotDriver.cs.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Sekai.Live;
using UnityEditor;
using UnityEngine;

namespace OpenSekai.EditorTools.Screenshots
{
    internal sealed class RepeatFrameTrace : IDisposable
    {
        private static string playSession = Guid.NewGuid().ToString("N");
        private readonly Func<long?> musicTime;
        private readonly List<object> events = new List<object>();
        private SpriteRenderer laneBase, divider, judge;
        private Transform scoreRoot;
        private readonly string laneOrderProbe;
        private SpriteRenderer raised;
        private int originalOrder;

        [InitializeOnEnterPlayMode]
        private static void EnterPlay(EnterPlayModeOptions options) => playSession = Guid.NewGuid().ToString("N");

        internal RepeatFrameTrace(Func<long?> musicTime, string laneOrderProbe)
        {
            if (laneOrderProbe != null && laneOrderProbe != "dividers" && laneOrderProbe != "judgeLine")
                throw new ArgumentException("Unknown lane order probe: " + laneOrderProbe);
            this.musicTime = musicTime;
            this.laneOrderProbe = laneOrderProbe;
            LiveMotion.TraceScore += Score;
            LiveMotion.TraceLane += Lane;
            LiveMotion.TraceMotionTick += Tick;
        }

        public void Dispose()
        {
            RestoreLaneOrder();
            LiveMotion.TraceScore -= Score;
            LiveMotion.TraceLane -= Lane;
            LiveMotion.TraceMotionTick -= Tick;
        }

        private static float[] Matrix(Transform t)
        {
            Matrix4x4 m = t.localToWorldMatrix;
            var values = new float[16];
            for (int i = 0; i < values.Length; ++i) values[i] = m[i];
            return values;
        }

        private static object Renderer(SpriteRenderer r)
        {
            if (r == null) return null;
            var sprite = r.sprite;
            var material = r.sharedMaterial;
            Color c = r.color;
            return new {
                name = r.name, sprite = sprite?.name, texture = sprite?.texture?.name,
                rect = sprite == null ? null : new[] { sprite.rect.x, sprite.rect.y, sprite.rect.width, sprite.rect.height },
                material = material?.name, shader = material?.shader?.name, queue = material?.renderQueue,
                rgba = new[] { c.r, c.g, c.b, c.a }, world = Matrix(r.transform),
                active = r.gameObject.activeInHierarchy, r.enabled, r.sortingLayerID, r.sortingOrder,
                mask = r.maskInteraction.ToString(), r.flipX, r.flipY
            };
        }

        private void Record(string kind, object state)
        {
            events.Add(new { kind, frame = Time.frameCount, musicMs = musicTime(), dt = Time.captureDeltaTime, state });
        }

        private void Tick(string phase)
        {
            if (scoreRoot != null) Record(phase, null);
        }

        private void Score(string kind, Transform root, int add, float elapsed)
        {
            scoreRoot = root;
            Record(kind, new { add, elapsed, x = root.localPosition.x });
        }

        private object LaneState() => new {
            laneBase = Renderer(laneBase), dividers = Renderer(divider), judgeLine = Renderer(judge)
        };

        private void Lane(SpriteRenderer laneBase, SpriteRenderer divider, SpriteRenderer judge)
        {
            RestoreLaneOrder();
            this.laneBase = laneBase;
            this.divider = divider;
            this.judge = judge;
            if (laneOrderProbe != null)
            {
                if (divider == null || judge == null || divider.sortingLayerID != judge.sortingLayerID ||
                    divider.sortingOrder != judge.sortingOrder)
                    throw new InvalidOperationException("The lane renderers do not share a sorting order.");
                raised = laneOrderProbe == "dividers" ? divider : judge;
                originalOrder = raised.sortingOrder;
                raised.sortingOrder = originalOrder + 1;
            }
            Record("laneSetup", LaneState());
        }

        private void RestoreLaneOrder()
        {
            if (raised != null) raised.sortingOrder = originalOrder;
            raised = null;
        }

        internal void Sample()
        {
            Record("sample", new {
                lane = LaneState(), scoreWorld = scoreRoot == null ? null : Matrix(scoreRoot),
                glyphs = scoreRoot == null ? null : scoreRoot.GetComponentsInChildren<SpriteRenderer>(true).Select(Renderer).ToArray()
            });
        }

        internal void Save(ShotRequest request)
        {
            File.WriteAllText(Path.Combine(request.outDir, "trace.json"), JsonConvert.SerializeObject(
                new { playSession, requestId = request.editorPreview.id, events }, Formatting.Indented));
        }
    }
}
