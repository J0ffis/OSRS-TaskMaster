package com.osrstaskmaster;

import java.awt.BorderLayout;
import java.awt.Color;
import java.awt.Dimension;
import java.awt.GridLayout;
import java.awt.image.BufferedImage;
import java.util.function.BiConsumer;
import java.util.function.Function;
import javax.swing.BorderFactory;
import javax.swing.Box;
import javax.swing.BoxLayout;
import javax.swing.JButton;
import javax.swing.JComponent;
import javax.swing.JLabel;
import javax.swing.JOptionPane;
import javax.swing.JPanel;
import javax.swing.SwingUtilities;
import net.runelite.client.ui.ColorScheme;
import net.runelite.client.ui.PluginPanel;

import static com.osrstaskmaster.PanelStyle.esc;

/**
 * The sidebar panel: Copy my profile, Open website and Save profile as buttons, plus a status
 * line. It holds no logic of its own; the buttons call back into {@link TaskMasterPlugin}. The
 * suggestions list is {@link PicksSection} (with {@link RouteSection} on top); colours and text
 * helpers are in {@link PanelStyle}, the help text in {@link PanelHelp}.
 */
@SuppressWarnings("serial") // a Swing panel: never serialized
class TaskMasterPanel extends PluginPanel implements UploadView
{
	interface Actions
	{
		void copyProfile();
		void openWebsite();
		void saveProfileAs();
		void copyShareLink();
		void deleteUploaded();
		/** New links for this account: every old link (yours and shared ones) stops working. */
		void resetLinks();
		/** Sync: upload the profile now and fetch the website's latest list. */
		void syncPicks();
		/** Whether the Sync button is shown (developer mode only: see UploadSettings.manualSyncAllowed). */
		default boolean manualSync()
		{
			return false;
		}
		/** The pinned route or progress changed (Swing thread): the on-screen route follows it. */
		void routeChanged(Picks picks, LiveProgress live);
		/** Open the website on one suggestion. */
		void openPick(String pickId);
		/** Add one suggestion to your goals (right-click a row). */
		void makeGoal(Picks.Pick pick);
	}

	private final JLabel status = new JLabel("Log in to create your profile.");
	private final JLabel help = new JLabel(PanelHelp.MANUAL);
	private final JPanel uploadButtons = new JPanel(new GridLayout(0, 1, 0, 8));
	private final JButton deleteButton = new JButton("Delete my uploaded data");
	private final JButton resetButton = new JButton("Reset my links");
	/** Your points and rank. Joining is a plugin setting, so this is only text. */
	private final JLabel hiscoreNote = new JLabel();
	private final IconSources icons = new IconSources();
	private final PicksSection picksSection;
	private final Actions actions;

	TaskMasterPanel(Actions actions)
	{
		this.actions = actions;
		setLayout(new BorderLayout());
		setBorder(BorderFactory.createEmptyBorder(10, 10, 10, 10));

		JPanel content = new JPanel();
		content.setLayout(new BoxLayout(content, BoxLayout.Y_AXIS));
		content.setBackground(ColorScheme.DARK_GRAY_COLOR);

		// A vertical stack, so each button keeps its own height (a grid made them all as tall as
		// the tallest row).
		JPanel top = new JPanel();
		top.setLayout(new BoxLayout(top, BoxLayout.Y_AXIS));
		top.setBackground(ColorScheme.DARK_GRAY_COLOR);
		JButton site = new JButton("Open website");
		site.addActionListener(e -> actions.openWebsite());
		JButton copy = new JButton("Copy my profile");
		copy.setToolTipText(PanelStyle.tip("Updates your profile and copies it, ready to paste on the website"));
		copy.addActionListener(e -> actions.copyProfile());

		uploadButtons.setBackground(ColorScheme.DARK_GRAY_COLOR);
		// No Upload now button: Sync (under Your next grinds) uploads straight away too.
		JButton share = new JButton("Copy share link");
		share.setToolTipText(PanelStyle.tip("A view-only link to your suggestions, for friends"));
		share.addActionListener(e -> actions.copyShareLink());
		uploadButtons.add(share);

		hiscoreNote.setForeground(Color.LIGHT_GRAY);
		hiscoreNote.setVisible(false);

		for (JComponent c : new JComponent[]{site, copy, uploadButtons, status, hiscoreNote})
		{
			c.setAlignmentX(LEFT_ALIGNMENT);
			if (c != status && c != hiscoreNote)
			{
				c.setMaximumSize(new Dimension(Integer.MAX_VALUE, c.getPreferredSize().height));
			}
			top.add(c);
			top.add(Box.createVerticalStrut(8));
		}

		picksSection = new PicksSection(actions, icons);

		help.setForeground(Color.LIGHT_GRAY);
		help.setBorder(BorderFactory.createEmptyBorder(12, 0, 8, 0));

		JButton folder = new JButton("Save profile as...");
		folder.setToolTipText(PanelStyle.tip("Save a copy of your profile as a file, to load on the website"));
		folder.addActionListener(e -> actions.saveProfileAs());
		deleteButton.setToolTipText(PanelStyle.tip("Deletes your profile and goals from the server and turns Automatic upload off"));
		deleteButton.addActionListener(e ->
		{
			int answer = JOptionPane.showConfirmDialog(this,
				"Delete your uploaded profile and goals from the OSRS TaskMaster server?\n"
					+ "Automatic upload will be switched off and your links will stop working.\n"
					+ "This can't be undone.",
				"Delete uploaded data", JOptionPane.OK_CANCEL_OPTION, JOptionPane.WARNING_MESSAGE);
			if (answer == JOptionPane.OK_OPTION)
			{
				actions.deleteUploaded();
			}
		});
		resetButton.setToolTipText(PanelStyle.tip("New links for your profile. Use if your link was shared by mistake"));
		resetButton.addActionListener(e ->
		{
			int answer = JOptionPane.showConfirmDialog(this,
				"Give your uploaded profile new links?\n"
					+ "Your goals and suggestions are kept, but every old link stops working:\n"
					+ "your own link and any share links you've given out.\n"
					+ "Use Open website and Copy share link again afterwards.",
				"Reset my links", JOptionPane.OK_CANCEL_OPTION, JOptionPane.QUESTION_MESSAGE);
			if (answer == JOptionPane.OK_OPTION)
			{
				actions.resetLinks();
			}
		});
		JPanel bottomButtons = new JPanel(new GridLayout(0, 1, 0, 8));
		bottomButtons.setBackground(ColorScheme.DARK_GRAY_COLOR);
		bottomButtons.add(folder);
		bottomButtons.add(resetButton);
		bottomButtons.add(deleteButton);

		for (JComponent c : new JComponent[]{top, picksSection, help, bottomButtons})
		{
			c.setAlignmentX(LEFT_ALIGNMENT);
			content.add(c);
		}
		add(content, BorderLayout.NORTH);
		setUploadEnabled(false, false);
	}

	/**
	 * Where icons come from: skill icons by name, item icons that load into a label, and game
	 * interface sprites by name (null until the game has loaded them).
	 */
	void setIconSources(Function<String, BufferedImage> skillIcons, BiConsumer<Integer, JLabel> itemIcons,
		Function<String, BufferedImage> sprites)
	{
		icons.set(skillIcons, itemIcons, sprites);
	}

	/** A sprite arrived from the game: redraw the list so it shows. */
	void iconsChanged()
	{
		picksSection.iconsChanged();
	}

	/** New picks from the service; null means the website hasn't saved any yet. */
	@Override
	public void setPicks(Picks picks, long picksAt)
	{
		picksSection.setPicks(picks, picksAt);
	}

	/** The latest progress; the list redraws with it. */
	void setProgress(LiveProgress live)
	{
		picksSection.setProgress(live);
	}

	/** A suggestion was added to your goals (or already was one). */
	@Override
	public void goalAdded(String pickId)
	{
		picksSection.goalAdded(pickId);
	}

	/**
	 * Show the upload buttons, the picks list and the upload help only while Automatic upload is
	 * on, and Delete my uploaded data while it's on or this account has uploaded before
	 * ({@code hasKey}), so it's never offered to players who don't use uploads.
	 */
	@Override
	public void setUploadEnabled(boolean on, boolean hasKey)
	{
		SwingUtilities.invokeLater(() ->
		{
			uploadButtons.setVisible(on);
			picksSection.setVisible(on);
			resetButton.setVisible(on);
			deleteButton.setVisible(on || hasKey);
			help.setText(on ? PanelHelp.UPLOAD : PanelHelp.MANUAL);
			if (on)
			{
				picksSection.render();
			}
			revalidate();
			repaint();
		});
	}

	/** A question of its own, not a status line: the player is in the settings then, where this panel isn't showing. */
	@Override
	public void offerReset()
	{
		SwingUtilities.invokeLater(() ->
		{
			Object[] answers = {"Reset my links", "Keep my links"};
			int answer = JOptionPane.showOptionDialog(this,
				"Your profile can no longer be looked up by name.\n"
					+ "Anyone who already has a link to it can still open it.\n\n"
					+ "Reset my links stops every shared link from working, and gives you new ones.\n"
					+ "Your goals and suggestions are kept.",
				"Reset your links too?", JOptionPane.DEFAULT_OPTION, JOptionPane.QUESTION_MESSAGE, null, answers, answers[1]);
			if (answer == 0)
			{
				actions.resetLinks();
			}
		});
	}

	@Override
	public void setHiscore(boolean joined, String line)
	{
		SwingUtilities.invokeLater(() ->
		{
			hiscoreNote.setText("<html><body style='width:145px'>Hiscores: " + esc(line == null ? HiscoreText.WAITING : line) + "</body></html>");
			hiscoreNote.setVisible(joined);
			revalidate();
			repaint();
		});
	}

	@Override
	public void setStatus(String text, boolean ok)
	{
		SwingUtilities.invokeLater(() ->
		{
			status.setText("<html><body style='width:145px'>" + esc(text) + "</body></html>");
			status.setForeground(ok ? new Color(0x8BC34A) : new Color(0xE57373));
		});
	}
}
