package com.osrstaskmaster;

import java.awt.BorderLayout;
import java.awt.Color;
import java.awt.Cursor;
import java.awt.Dimension;
import java.awt.event.MouseAdapter;
import java.awt.event.MouseEvent;
import java.util.ArrayList;
import java.util.List;
import javax.swing.BorderFactory;
import javax.swing.Box;
import javax.swing.BoxLayout;
import javax.swing.JComponent;
import javax.swing.JLabel;
import javax.swing.JPanel;
import net.runelite.client.ui.ColorScheme;
import net.runelite.client.ui.FontManager;

import static com.osrstaskmaster.PanelStyle.ROUTE_GOAL;
import static com.osrstaskmaster.PanelStyle.ROUTE_GOLD;
import static com.osrstaskmaster.PanelStyle.esc;
import static com.osrstaskmaster.PanelStyle.note;

/**
 * "Your route": the route pinned with the website's route planner, shown above the suggestions.
 * Hidden when no route is pinned.
 */
@SuppressWarnings("serial") // a Swing panel: never serialized
class RouteSection extends JPanel
{
	/** Route steps shown at a time; the website has the rest. */
	private static final int SHOWN = 4;

	private final Runnable openWebsite;
	private final JLabel count = new JLabel();
	private final JPanel list = new JPanel();

	RouteSection(Runnable openWebsite)
	{
		this.openWebsite = openWebsite;
		setLayout(new BoxLayout(this, BoxLayout.Y_AXIS));
		setBackground(ColorScheme.DARK_GRAY_COLOR);
		setBorder(BorderFactory.createEmptyBorder(0, 0, 14, 0));

		JPanel head = new JPanel(new BorderLayout(6, 0));
		head.setBackground(ColorScheme.DARK_GRAY_COLOR);
		JLabel title = new JLabel("Your route");
		title.setFont(FontManager.getRunescapeBoldFont());
		title.setForeground(Color.WHITE);
		count.setFont(FontManager.getRunescapeSmallFont());
		count.setForeground(Color.GRAY);
		head.add(title, BorderLayout.CENTER);
		head.add(count, BorderLayout.EAST);

		list.setLayout(new BoxLayout(list, BoxLayout.Y_AXIS));
		list.setBackground(ColorScheme.DARK_GRAY_COLOR);

		for (JComponent c : new JComponent[]{head, list})
		{
			c.setAlignmentX(LEFT_ALIGNMENT);
			if (c == head)
			{
				c.setMaximumSize(new Dimension(Integer.MAX_VALUE, c.getPreferredSize().height));
			}
			add(c);
			add(Box.createVerticalStrut(6));
		}
		setAlignmentX(LEFT_ALIGNMENT);
		setVisible(false);
	}

	/** The pinned route's next steps, skipping any the plugin's own profile shows done. */
	void render(Picks picks, LiveProgress live)
	{
		list.removeAll();
		Picks.Route r = picks == null ? null : picks.route;
		if (r == null || r.steps().isEmpty())
		{
			setVisible(false);
			return;
		}
		List<Picks.Step> open = openSteps(r, live);
		int doneSince = r.steps().size() - open.size();
		count.setText((r.done + doneSince) + " of " + r.total + " done");
		if (open.isEmpty())
		{
			list.add(note("Every step here is done. Open the website for the rest of your route."));
		}
		for (int i = 0; i < Math.min(SHOWN, open.size()); i++)
		{
			list.add(row(open.get(i), i == 0, r.goals != null && r.goals.size() > 1));
			list.add(Box.createVerticalStrut(4));
		}
		int more = Math.max(0, r.left - doneSince - Math.min(SHOWN, open.size()));
		JLabel foot = new JLabel("<html><body style='width:145px'>"
			+ (more > 0 ? more + " more step" + (more == 1 ? "" : "s") + " after these. " : "")
			+ "Planned on the website: change or unpin it there.</body></html>");
		foot.setFont(FontManager.getRunescapeSmallFont());
		foot.setForeground(Color.GRAY);
		foot.setAlignmentX(LEFT_ALIGNMENT);
		list.add(foot);
		setVisible(true);
		list.revalidate();
		list.repaint();
	}

	/** The route's steps still to do, in order: skips any the plugin's own profile shows done. */
	static List<Picks.Step> openSteps(Picks.Route r, LiveProgress live)
	{
		List<Picks.Step> open = new ArrayList<>();
		for (Picks.Step s : r.steps())
		{
			if (!live.isDone(s))
			{
				open.add(s);
			}
		}
		return open;
	}

	/** The sub-line under a route step: its time, which goals it's for, anything else it needs. */
	static String stepDetail(Picks.Step s, boolean showFor)
	{
		List<String> parts = new ArrayList<>();
		if (s.goal)
		{
			parts.add("Finishes a goal");
		}
		if (s.hours != null && !s.hours.isEmpty())
		{
			parts.add(s.hours.substring(0, 1).toUpperCase() + s.hours.substring(1));
		}
		if (showFor && !s.goal && s.forGoals != null && !s.forGoals.isEmpty())
		{
			parts.add("For: " + String.join(", ", s.forGoals));
		}
		if (s.note != null && !s.note.isEmpty())
		{
			parts.add(s.note);
		}
		return parts.isEmpty() ? null : String.join(" · ", parts);
	}

	private JComponent row(Picks.Step s, boolean next, boolean showFor)
	{
		JPanel row = new JPanel();
		row.setLayout(new BoxLayout(row, BoxLayout.Y_AXIS));
		row.setBackground(ColorScheme.DARKER_GRAY_COLOR);
		row.setBorder(BorderFactory.createCompoundBorder(
			BorderFactory.createMatteBorder(0, 3, 0, 0, next ? ROUTE_GOLD : ColorScheme.MEDIUM_GRAY_COLOR),
			BorderFactory.createEmptyBorder(5, 7, 5, 6)));
		row.setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
		row.setToolTipText(PanelStyle.tip("Open your route on the website"));
		if (next)
		{
			JLabel tag = new JLabel("NEXT");
			tag.setFont(FontManager.getRunescapeSmallFont());
			tag.setForeground(ROUTE_GOLD);
			tag.setAlignmentX(LEFT_ALIGNMENT);
			row.add(tag);
		}
		JLabel title = new JLabel("<html><body style='width:135px'>" + esc(s.title) + "</body></html>");
		title.setForeground(s.goal ? ROUTE_GOAL : Color.WHITE);
		title.setAlignmentX(LEFT_ALIGNMENT);
		row.add(title);
		String detail = stepDetail(s, showFor);
		if (detail != null)
		{
			JLabel sub = new JLabel("<html><body style='width:135px'>" + esc(detail) + "</body></html>");
			sub.setFont(FontManager.getRunescapeSmallFont());
			sub.setForeground(new Color(0xA8A8A8));
			sub.setAlignmentX(LEFT_ALIGNMENT);
			row.add(Box.createVerticalStrut(2));
			row.add(sub);
		}
		row.setAlignmentX(LEFT_ALIGNMENT);
		row.setMaximumSize(new Dimension(Integer.MAX_VALUE, row.getPreferredSize().height));
		row.addMouseListener(new MouseAdapter()
		{
			@Override
			public void mouseClicked(MouseEvent e)
			{
				openWebsite.run();
			}

			@Override
			public void mouseEntered(MouseEvent e)
			{
				row.setBackground(ColorScheme.DARK_GRAY_HOVER_COLOR);
			}

			@Override
			public void mouseExited(MouseEvent e)
			{
				row.setBackground(ColorScheme.DARKER_GRAY_COLOR);
			}
		});
		return row;
	}
}
