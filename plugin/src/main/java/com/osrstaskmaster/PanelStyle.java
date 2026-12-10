package com.osrstaskmaster;

import java.awt.Color;
import java.awt.Component;
import java.util.HashMap;
import java.util.Map;
import javax.swing.JLabel;

/** Colours, labels and small text helpers shared by the sidebar panel's sections. */
final class PanelStyle
{
	private PanelStyle()
	{
	}

	// Tier and category colours match the website (styles.css).
	// The last, "Collection log" (Picks.CLOG), is only offered while the website sends it.
	static final String[] TIER_LABELS = {"Quick wins", "Balanced", "Long haul", "Challenges", "Mixed", "Collection log"};
	static final Color[] TIER_COLORS = {new Color(0xC4884F), new Color(0x7D86D4), new Color(0x8E2440), new Color(0xD9DDE3),
		new Color(0x5FC7B5), new Color(0xB48CE0)};
	static final Map<String, Color> CATEGORY_COLORS = new HashMap<>();
	static final Map<String, String> CATEGORY_LABELS = new HashMap<>();

	static
	{
		String[][] cats = {
			{"levels", "Levels", "6FA8DC"}, {"quests", "Quests", "E0B04A"}, {"diaries", "Achievement diaries", "8BBF5A"},
			{"combat", "Combat achievements", "F0875E"}, {"clog", "Collection log", "B48CE0"}, {"pets", "Pets", "E85DD5"},
			{"goals", "Goals", "5FC7B5"},
		};
		for (String[] c : cats)
		{
			CATEGORY_LABELS.put(c[0], c[1]);
			CATEGORY_COLORS.put(c[0], new Color(Integer.parseInt(c[2], 16)));
		}
	}

	static final Color ROUTE_GOLD = new Color(0xE0B04A);
	static final Color ROUTE_GOAL = new Color(0x8BBF5A);

	/** The colour of a pick's own tier ("Quick", "Medium", "Long"), or the fallback. */
	static Color effortColor(String effort, Color fallback)
	{
		for (int i = 0; i < 3; i++)
		{
			if (Picks.TIERS[i].equals(effort))
			{
				return TIER_COLORS[i];
			}
		}
		return fallback;
	}

	/** A grey wrapped line of text, for "nothing here" messages. */
	static JLabel note(String text)
	{
		JLabel l = new JLabel("<html><body style='width:145px'>" + esc(text) + "</body></html>");
		l.setForeground(Color.LIGHT_GRAY);
		l.setAlignmentX(Component.LEFT_ALIGNMENT);
		return l;
	}

	/** A tooltip that wraps at a fixed width, so a long one never runs off the edge of the client. */
	static String tip(String text)
	{
		return "<html><body style='width:220px'>" + esc(text) + "</body></html>";
	}

	static String ago(long at)
	{
		long min = Math.max(0, (System.currentTimeMillis() - at) / 60_000);
		if (min < 1)
		{
			return "just now";
		}
		if (min < 60)
		{
			return min + " min ago";
		}
		if (min < 48 * 60)
		{
			return (min / 60) + " h ago";
		}
		return (min / (24 * 60)) + " days ago";
	}

	static String esc(String s)
	{
		// Game names (quests especially) use non-breaking spaces, which would stop long titles wrapping.
		return s == null ? "" : s.replace(' ', ' ').replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
	}
}
