package com.osrstaskmaster;

import java.awt.Color;
import java.awt.Dimension;
import java.awt.Graphics2D;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import javax.inject.Inject;
import javax.inject.Singleton;
import net.runelite.client.ui.overlay.OverlayPanel;
import net.runelite.client.ui.overlay.OverlayPosition;
import net.runelite.client.ui.overlay.components.LineComponent;
import net.runelite.client.ui.overlay.components.TitleComponent;

/**
 * "Your route" on the game screen: the next few steps of the route pinned on the website, so they
 * can be followed without opening the side panel. Off by default (a setting). Shows nothing when no
 * route is pinned or every step is done.
 * A singleton: the plugin registers it with RuneLite and the panel feeds it, so both must hold the
 * same instance.
 */
@Singleton
class RouteOverlay extends OverlayPanel
{
	private static final int MAX_CHARS = 36;
	private static final Color GOLD = new Color(0xE0B04A);
	private static final Color GOAL = new Color(0x8BBF5A);

	/** One line of the overlay. */
	static final class Line
	{
		final String text;
		final boolean next;
		final boolean goal;

		Line(String text, boolean next, boolean goal)
		{
			this.text = text;
			this.next = next;
			this.goal = goal;
		}
	}

	private final TaskMasterConfig config;
	/** Swapped whole from the Swing thread, read on the client thread. */
	private volatile Snapshot snapshot = Snapshot.EMPTY;

	private static final class Snapshot
	{
		static final Snapshot EMPTY = new Snapshot("", Collections.emptyList());

		final String heading;
		final List<Line> lines;

		Snapshot(String heading, List<Line> lines)
		{
			this.heading = heading;
			this.lines = lines;
		}
	}

	@Inject
	RouteOverlay(TaskMasterConfig config)
	{
		this.config = config;
		setPosition(OverlayPosition.TOP_LEFT);
	}

	/** The pinned route or the player's progress changed (called on the Swing thread). */
	void update(Picks picks, LiveProgress live)
	{
		Picks.Route r = picks == null ? null : picks.route;
		if (r == null)
		{
			snapshot = Snapshot.EMPTY;
			return;
		}
		List<Picks.Step> open = RouteSection.openSteps(r, live);
		int done = r.done + (r.steps().size() - open.size());
		snapshot = new Snapshot("Route: " + done + " of " + r.total + " done", lines(open, 6));
	}

	/** Up to {@code max} lines for the steps still to do; the first is the next one. */
	static List<Line> lines(List<Picks.Step> open, int max)
	{
		List<Line> out = new ArrayList<>();
		for (int i = 0; i < Math.min(max, open.size()); i++)
		{
			Picks.Step s = open.get(i);
			out.add(new Line(clip(s.title), i == 0, s.goal));
		}
		return out;
	}

	static String clip(String title)
	{
		String t = title == null ? "" : title.trim();
		return t.length() > MAX_CHARS ? t.substring(0, MAX_CHARS - 3).trim() + "..." : t;
	}

	@Override
	public Dimension render(Graphics2D g)
	{
		Snapshot s = snapshot;
		if (!config.routeOverlay() || s.lines.isEmpty())
		{
			return null;
		}
		getPanelComponent().getChildren().add(TitleComponent.builder().text(s.heading).color(GOLD).build());
		int shown = Math.max(1, Math.min(config.routeOverlaySteps(), s.lines.size()));
		for (int i = 0; i < shown; i++)
		{
			Line l = s.lines.get(i);
			getPanelComponent().getChildren().add(LineComponent.builder()
				.left((l.next ? "Next: " : "") + l.text)
				.leftColor(l.goal ? GOAL : l.next ? Color.WHITE : Color.LIGHT_GRAY)
				.build());
		}
		return super.render(g);
	}
}
