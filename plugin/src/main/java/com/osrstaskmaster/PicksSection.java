package com.osrstaskmaster;

import java.awt.BorderLayout;
import java.awt.Color;
import java.awt.Cursor;
import java.awt.Dimension;
import java.awt.GridLayout;
import java.awt.Insets;
import java.awt.event.MouseAdapter;
import java.awt.event.MouseEvent;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import javax.swing.BorderFactory;
import javax.swing.Box;
import javax.swing.BoxLayout;
import javax.swing.ImageIcon;
import javax.swing.JButton;
import javax.swing.JComboBox;
import javax.swing.JComponent;
import javax.swing.JLabel;
import javax.swing.JMenuItem;
import javax.swing.JPanel;
import javax.swing.JPopupMenu;
import javax.swing.JProgressBar;
import javax.swing.SwingConstants;
import javax.swing.SwingUtilities;
import net.runelite.client.ui.ColorScheme;
import net.runelite.client.ui.FontManager;

import static com.osrstaskmaster.PanelStyle.CATEGORY_COLORS;
import static com.osrstaskmaster.PanelStyle.CATEGORY_LABELS;
import static com.osrstaskmaster.PanelStyle.TIER_COLORS;
import static com.osrstaskmaster.PanelStyle.TIER_LABELS;
import static com.osrstaskmaster.PanelStyle.ago;
import static com.osrstaskmaster.PanelStyle.effortColor;
import static com.osrstaskmaster.PanelStyle.esc;
import static com.osrstaskmaster.PanelStyle.note;

/**
 * "Your next grinds": the website's suggestions for the chosen tier, a page at a time, under
 * "Your route". Hidden until Automatic upload is on.
 */
@SuppressWarnings("serial") // a Swing panel: never serialized
class PicksSection extends JPanel
{
	/** Rows shown at a time; Refresh steps to the next ones. */
	private static final int PAGE_SIZE = 5;
	/** Longest description shown on a row; the tooltip shows the whole text. */
	private static final int DETAIL_MAX = 90;

	private final TaskMasterPanel.Actions actions;
	private final IconSources icons;
	private final RouteSection route;
	private final JComboBox<String> tierBox = new JComboBox<>(Arrays.copyOf(TIER_LABELS, Picks.CLOG));
	private final JPanel list = new JPanel();
	private final JLabel footnote = new JLabel();
	private final JButton nextButton = new JButton("Refresh");
	/** Which page of each tier is showing. */
	private final int[] page = new int[Picks.TIERS.length];
	/** Suggestions made into goals from this panel; their rows say so until the list changes. */
	private final Set<String> goalPicks = new HashSet<>();
	private Picks picks;
	private long picksAt;
	/**
	 * The player's progress (the plugin's own profile and the website's goals): drops suggestions
	 * finished since the website made the list and keeps the rest's bars and counts current.
	 */
	private LiveProgress live = LiveProgress.NONE;

	PicksSection(TaskMasterPanel.Actions actions, IconSources icons)
	{
		this.actions = actions;
		this.icons = icons;
		this.route = new RouteSection(actions::openWebsite);

		setLayout(new BoxLayout(this, BoxLayout.Y_AXIS));
		setBackground(ColorScheme.DARK_GRAY_COLOR);
		setBorder(BorderFactory.createEmptyBorder(14, 0, 0, 0));

		// Title on its own row and the buttons on the next: side by side, a narrow panel (or a
		// bigger font) cut the title to "Your next g...".
		JPanel head = new JPanel(new BorderLayout(0, 6));
		head.setBackground(ColorScheme.DARK_GRAY_COLOR);
		JLabel title = new JLabel("Your next grinds");
		title.setFont(FontManager.getRunescapeBoldFont());
		title.setForeground(Color.WHITE);
		// Refresh: show the next suggestions in this tier (no network). Sync: upload now and fetch
		// the website's latest list, dropping anything finished in game.
		nextButton.setToolTipText(PanelStyle.tip("Show different suggestions from this tier"));
		nextButton.setMargin(new Insets(1, 6, 1, 6));
		nextButton.addActionListener(e ->
		{
			int t = Math.max(0, tierBox.getSelectedIndex());
			page[t]++;
			render();
		});
		// Sync exists only in developer-mode builds (the launchers): in the released plugin, uploads
		// follow their own schedule, so nobody can force extra requests on the upload service.
		boolean manualSync = actions.manualSync();
		JPanel buttons = new JPanel(new GridLayout(1, manualSync ? 2 : 1, 4, 0));
		buttons.setOpaque(false);
		buttons.add(nextButton);
		if (manualSync)
		{
			JButton sync = new JButton("Sync");
			sync.setToolTipText(PanelStyle.tip("Uploads your progress now and fetches the website's list. Finished tasks drop off."));
			sync.setMargin(new Insets(1, 6, 1, 6));
			sync.addActionListener(e -> actions.syncPicks());
			buttons.add(sync);
		}
		head.add(title, BorderLayout.NORTH);
		head.add(buttons, BorderLayout.CENTER);

		tierBox.setToolTipText(PanelStyle.tip("Which tier of suggestions to show"));
		tierBox.addActionListener(e -> render());

		list.setLayout(new BoxLayout(list, BoxLayout.Y_AXIS));
		list.setBackground(ColorScheme.DARK_GRAY_COLOR);

		footnote.setForeground(Color.GRAY);
		footnote.setFont(FontManager.getRunescapeSmallFont());

		add(route);
		for (JComponent c : new JComponent[]{head, tierBox, list, footnote})
		{
			c.setAlignmentX(LEFT_ALIGNMENT);
			if (c == head || c == tierBox)
			{
				c.setMaximumSize(new Dimension(Integer.MAX_VALUE, c.getPreferredSize().height));
			}
			add(c);
			add(Box.createVerticalStrut(6));
		}
		setVisible(false);
	}

	/** New picks from the service; null means the website hasn't saved any yet. */
	void setPicks(Picks picks, long picksAt)
	{
		SwingUtilities.invokeLater(() ->
		{
			// A new list from the website starts every tier at its top suggestions again, and
			// drops the "Goal ✓" marks: the website made it knowing those goals.
			if (picks == null || picksAt != this.picksAt)
			{
				Arrays.fill(page, 0);
				goalPicks.clear();
			}
			this.picks = picks;
			this.picksAt = picksAt;
			// "Collection log" while the website sends that list ("Fastest logs first" on there);
			// picked when it goes away, the panel falls back to Quick wins.
			boolean clog = picks != null && !picks.tier(Picks.TIERS[Picks.CLOG]).isEmpty();
			boolean shown = tierBox.getItemCount() > Picks.CLOG;
			if (clog && !shown)
			{
				tierBox.addItem(TIER_LABELS[Picks.CLOG]);
			}
			else if (!clog && shown)
			{
				if (tierBox.getSelectedIndex() == Picks.CLOG)
				{
					tierBox.setSelectedIndex(0);
				}
				tierBox.removeItemAt(Picks.CLOG);
			}
			render();
		});
	}

	/** The latest progress; the list redraws with it. */
	void setProgress(LiveProgress live)
	{
		SwingUtilities.invokeLater(() ->
		{
			this.live = live == null ? LiveProgress.NONE : live;
			render();
		});
	}

	/** A suggestion was added to your goals (or already was one). */
	void goalAdded(String pickId)
	{
		SwingUtilities.invokeLater(() ->
		{
			goalPicks.add(pickId);
			render();
		});
	}

	/** A sprite arrived from the game: redraw the list so it shows. */
	void iconsChanged()
	{
		SwingUtilities.invokeLater(this::render);
	}

	void render()
	{
		route.render(picks, live);
		actions.routeChanged(picks, live);
		list.removeAll();
		int tier = Math.max(0, tierBox.getSelectedIndex());
		nextButton.setVisible(false);
		if (picks == null)
		{
			list.add(note("Click Open website once: the website fills this list with your suggestions."));
			footnote.setText("");
		}
		else
		{
			List<Picks.Pick> all = picks.tier(Picks.TIERS[tier]);
			List<Picks.Pick> open = new ArrayList<>();
			for (Picks.Pick p : all)
			{
				if (!live.isDone(p))
				{
					open.add(live.refresh(p));
				}
			}
			int finished = all.size() - open.size();
			int pages = Math.max(1, (open.size() + PAGE_SIZE - 1) / PAGE_SIZE);
			int current = Math.floorMod(page[tier], pages);
			page[tier] = current;
			nextButton.setVisible(open.size() > PAGE_SIZE);
			if (open.isEmpty())
			{
				list.add(note(all.isEmpty()
					? "No " + TIER_LABELS[tier].toLowerCase() + " right now. Try another tier."
					: "You've finished every " + TIER_LABELS[tier].toLowerCase() + " suggestion here. Open the website for new ones."));
			}
			int from = current * PAGE_SIZE;
			for (Picks.Pick p : open.subList(Math.min(from, open.size()), Math.min(from + PAGE_SIZE, open.size())))
			{
				// Mixed rows are coloured by their own tier, as on the website.
				list.add(row(p, tier == Picks.MIX ? effortColor(p.effort, TIER_COLORS[tier]) : TIER_COLORS[tier]));
				list.add(Box.createVerticalStrut(4));
			}
			String showing = open.size() > PAGE_SIZE
				? (from + 1) + "–" + Math.min(from + PAGE_SIZE, open.size()) + " of " + open.size() + " (Refresh for more). "
				: "";
			String done = finished > 0 ? finished + " finished since then. " : "";
			String filters = picks.filters == null || picks.filters.isEmpty() ? "" : " (" + picks.filters + ")";
			footnote.setText("<html><body style='width:145px'>" + showing + done + "From the website, "
				+ (picksAt > 0 ? ago(picksAt) : "earlier") + esc(filters) + ". Open the website for a fresh list.</body></html>");
		}
		list.revalidate();
		list.repaint();
		revalidate();
	}

	/**
	 * The description to show under a row's title (e.g. "Royal Titans: Kill the Royal Titans
	 * while..."), or null when it adds nothing.
	 */
	static String shortDetail(Picks.Pick p)
	{
		String d = p.detail == null ? "" : p.detail.trim();
		if (d.isEmpty() || d.equalsIgnoreCase(p.title))
		{
			return null;
		}
		if (d.length() > DETAIL_MAX)
		{
			int cut = d.lastIndexOf(' ', DETAIL_MAX - 1);
			d = d.substring(0, cut > 40 ? cut : DETAIL_MAX - 1) + "…";
		}
		return d;
	}

	/** " · ~12 h" for a row the website timed under "Fastest logs first", else "". */
	static String estLabel(Picks.Pick p)
	{
		return p.est == null || p.est.trim().isEmpty() ? "" : " · " + p.est.trim();
	}

	/** " · 25 pts", what the row is worth on the hiscores, or "" when it isn't worth any. */
	static String pointsLabel(Picks.Pick p)
	{
		return p.pts > 0 ? " · " + p.pts + " pts" : "";
	}

	private JComponent row(Picks.Pick p, Color tierColor)
	{
		JPanel row = new JPanel(new BorderLayout(8, 0));
		row.setBackground(ColorScheme.DARKER_GRAY_COLOR);
		row.setBorder(BorderFactory.createCompoundBorder(
			BorderFactory.createMatteBorder(0, 3, 0, 0, tierColor),
			BorderFactory.createEmptyBorder(6, 6, 6, 6)));
		row.setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
		boolean isGoal = goalPicks.contains(p.id);
		row.setToolTipText("<html><body style='width:220px'>" + esc(p.detail) + "<br><i>Click to open on the website"
			+ (p.goal != null && !isGoal ? ". Right-click to make it a goal." : "") + "</i></body></html>");

		JLabel icon = new JLabel();
		icon.setPreferredSize(new Dimension(32, 32));
		icon.setHorizontalAlignment(SwingConstants.CENTER);
		icon.setVerticalAlignment(SwingConstants.TOP);
		if (p.icon != null && p.icon.item != null)
		{
			icons.item(p.icon.item, icon);
		}
		else if (p.icon != null && p.icon.skill != null && icons.skill(p.icon.skill) != null)
		{
			icon.setIcon(new ImageIcon(icons.skill(p.icon.skill)));
		}
		else if (icons.sprite(p.category, 28) != null)
		{
			// The game's own icon for the category: quest list, diary, CA sword, collection log.
			icon.setIcon(icons.sprite(p.category, 28));
		}
		else
		{
			// No game icon yet: a diamond in the category's colour.
			icon.setText("◆");
			icon.setFont(icon.getFont().deriveFont(18f));
			icon.setForeground(CATEGORY_COLORS.getOrDefault(p.category, Color.GRAY));
		}

		JPanel text = new JPanel();
		text.setLayout(new BoxLayout(text, BoxLayout.Y_AXIS));
		text.setOpaque(false);
		// Wilderness rows: the game's PvP skull (the ☠ character until the sprite has loaded).
		ImageIcon skull = p.wilderness ? icons.sprite("skull", 12) : null;
		JLabel cat = new JLabel((p.wilderness ? (skull != null ? "" : "☠ ") + "Wilderness · " : "") + CATEGORY_LABELS.getOrDefault(p.category, "")
			+ estLabel(p) + pointsLabel(p) + (isGoal ? " · Goal ✓" : ""));
		if (skull != null)
		{
			cat.setIcon(skull);
			cat.setIconTextGap(4);
		}
		cat.setFont(FontManager.getRunescapeSmallFont());
		cat.setForeground(p.wilderness ? new Color(0xFF8A7A) : CATEGORY_COLORS.getOrDefault(p.category, Color.GRAY));
		JLabel title = new JLabel("<html><body style='width:104px'>" + esc(p.title) + "</body></html>");
		title.setForeground(Color.WHITE);
		cat.setAlignmentX(LEFT_ALIGNMENT);
		title.setAlignmentX(LEFT_ALIGNMENT);
		text.add(cat);
		text.add(title);
		// What the task actually asks (a CA's requirement, XP to go, where an item drops), so the
		// row makes sense without opening the website. Long ones are cut; the tooltip has it all.
		String detail = shortDetail(p);
		if (detail != null)
		{
			JLabel desc = new JLabel("<html><body style='width:104px'>" + esc(detail) + "</body></html>");
			desc.setFont(FontManager.getRunescapeSmallFont());
			desc.setForeground(new Color(0xA8A8A8));
			desc.setAlignmentX(LEFT_ALIGNMENT);
			text.add(Box.createVerticalStrut(2));
			text.add(desc);
		}
		if (p.progress != null && p.progress > 0)
		{
			JProgressBar bar = new JProgressBar(0, 1000);
			bar.setValue((int) Math.round(p.progress * 1000));
			bar.setPreferredSize(new Dimension(130, 4));
			bar.setMaximumSize(new Dimension(Integer.MAX_VALUE, 4));
			bar.setForeground(tierColor);
			bar.setBackground(ColorScheme.DARK_GRAY_COLOR);
			bar.setBorderPainted(false);
			bar.setAlignmentX(LEFT_ALIGNMENT);
			text.add(Box.createVerticalStrut(4));
			text.add(bar);
		}

		row.add(icon, BorderLayout.WEST);
		row.add(text, BorderLayout.CENTER);
		row.setAlignmentX(LEFT_ALIGNMENT);
		row.setMaximumSize(new Dimension(Integer.MAX_VALUE, row.getPreferredSize().height));
		row.addMouseListener(new MouseAdapter()
		{
			/** This click opened the menu, so it doesn't open the website as well. */
			private boolean menuShown;

			// The menu opens on whatever the system calls a menu click (isPopupTrigger): a right
			// click, on press on macOS and Linux but on release on Windows, and Ctrl-click on macOS.
			@Override
			public void mousePressed(MouseEvent e)
			{
				menuShown = false;
				showMenu(e);
			}

			@Override
			public void mouseReleased(MouseEvent e)
			{
				showMenu(e);
			}

			private void showMenu(MouseEvent e)
			{
				if (e.isPopupTrigger() && !menuShown)
				{
					menuShown = true;
					rowMenu(p, isGoal).show(row, e.getX(), e.getY());
				}
			}

			@Override
			public void mouseClicked(MouseEvent e)
			{
				if (!menuShown && SwingUtilities.isLeftMouseButton(e))
				{
					actions.openPick(p.id);
				}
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

	/** A row's right-click menu: Make it a goal, Open on the website. */
	private JPopupMenu rowMenu(Picks.Pick p, boolean isGoal)
	{
		JPopupMenu menu = new JPopupMenu();
		JMenuItem goal = new JMenuItem(isGoal ? "Already one of your goals" : "Make it a goal");
		goal.setEnabled(p.goal != null && !isGoal);
		if (p.goal == null)
		{
			goal.setToolTipText(PanelStyle.tip("This kind of suggestion can't be a goal"));
		}
		goal.addActionListener(e -> actions.makeGoal(p));
		JMenuItem open = new JMenuItem("Open on the website");
		open.addActionListener(e -> actions.openPick(p.id));
		menu.add(goal);
		menu.add(open);
		return menu;
	}
}
