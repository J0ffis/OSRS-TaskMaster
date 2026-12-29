package com.osrstaskmaster;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import com.google.gson.Gson;
import java.awt.Component;
import java.awt.Container;
import java.util.ArrayList;
import java.util.List;
import javax.swing.AbstractButton;
import javax.swing.JComboBox;
import javax.swing.SwingUtilities;
import org.junit.Test;

/** The sidebar panel builds and redraws without a display: modes, tiers, Refresh and the click callbacks. */
public class PanelSmokeTest
{
	private static final String PICKS = "{\"tiers\": {\"Quick\": ["
		+ "{\"id\":\"a1\",\"title\":\"One\",\"detail\":\"d\",\"category\":\"levels\"},"
		+ "{\"id\":\"a2\",\"title\":\"Two\",\"detail\":\"d\",\"category\":\"quests\"},"
		+ "{\"id\":\"a3\",\"title\":\"Three\",\"detail\":\"d\",\"category\":\"pets\"},"
		+ "{\"id\":\"a4\",\"title\":\"Four\",\"detail\":\"d\",\"category\":\"pets\"},"
		+ "{\"id\":\"a5\",\"title\":\"Five\",\"detail\":\"d\",\"category\":\"pets\"},"
		+ "{\"id\":\"a6\",\"title\":\"Six\",\"detail\":\"d\",\"category\":\"pets\"}],"
		+ "\"Clog\": [{\"id\":\"c1\",\"title\":\"Tear\",\"detail\":\"d\",\"category\":\"clog\"}]}}";

	private final List<String> calls = new ArrayList<>();

	private TaskMasterPanel panel()
	{
		return new TaskMasterPanel(new TaskMasterPanel.Actions()
		{
			@Override public void copyProfile() { calls.add("copy"); }
			@Override public void openWebsite() { calls.add("open"); }
			@Override public void saveProfileAs() { calls.add("save"); }
			@Override public void copyShareLink() { calls.add("share"); }
			@Override public void deleteUploaded() { calls.add("delete"); }
			@Override public void resetLinks() { calls.add("reset"); }
			@Override public void syncPicks() { calls.add("sync"); }
			@Override public boolean manualSync() { return true; }
			@Override public void routeChanged(Picks picks, LiveProgress live) { }
			@Override public void openPick(String id) { calls.add("pick " + id); }
			@Override public void makeGoal(Picks.Pick p) { calls.add("goal " + p.id); }
		});
	}

	private static void flush() throws Exception
	{
		SwingUtilities.invokeAndWait(() -> { });
	}

	private static <T extends Component> T find(Component c, Class<T> type, String text)
	{
		if (type.isInstance(c) && (text == null || (c instanceof AbstractButton && text.equals(((AbstractButton) c).getText()))))
		{
			return type.cast(c);
		}
		if (c instanceof Container)
		{
			for (Component k : ((Container) c).getComponents())
			{
				T found = find(k, type, text);
				if (found != null)
				{
					return found;
				}
			}
		}
		return null;
	}

	private static <T extends Component> T need(Component c, Class<T> type, String text)
	{
		T found = find(c, type, text);
		assertTrue("missing " + type.getSimpleName() + " " + text, found != null);
		return found;
	}

	@Test
	public void picksShowOnlyWhileUploadIsOn() throws Exception
	{
		TaskMasterPanel panel = panel();
		flush();
		PicksSection section = need(panel, PicksSection.class, null);
		assertTrue(!section.isVisible());
		panel.setUploadEnabled(true, true);
		panel.setPicks(new Gson().fromJson(PICKS, Picks.class), 1);
		flush();
		assertTrue(section.isVisible());
		assertTrue(need(panel, AbstractButton.class, "Refresh").isVisible());
		panel.setUploadEnabled(false, true);
		flush();
		assertTrue(!section.isVisible());
	}

	@Test
	public void collectionLogTierAppearsWithTheWebsitesList() throws Exception
	{
		TaskMasterPanel panel = panel();
		JComboBox<?> tiers = need(panel, JComboBox.class, null);
		assertEquals(Picks.CLOG, tiers.getItemCount());
		panel.setUploadEnabled(true, true);
		panel.setPicks(new Gson().fromJson(PICKS, Picks.class), 1);
		flush();
		assertEquals(Picks.CLOG + 1, tiers.getItemCount());
		panel.setPicks(null, 0);
		flush();
		assertEquals(Picks.CLOG, tiers.getItemCount());
	}

	@Test
	public void theHiscoresLineIsOnlyTextAndShowsOnlyWhileJoined() throws Exception
	{
		TaskMasterPanel panel = panel();
		panel.setUploadEnabled(true, true);
		flush();
		assertEquals("joining is a plugin setting, not a panel control", null, find(panel, javax.swing.JCheckBox.class, null));
		assertEquals("nothing until joined", null, hiscoreLine(panel));
		panel.setHiscore(true, null);
		flush();
		assertTrue(hiscoreLine(panel).contains(HiscoreText.WAITING));
		panel.setHiscore(true, "5 pts · 1 task · rank 2");
		flush();
		assertTrue(hiscoreLine(panel).contains("Hiscores: 5 pts · 1 task · rank 2"));
		panel.setHiscore(false, null);
		flush();
		assertEquals(null, hiscoreLine(panel));
	}

	/** The visible hiscores line's text, or null. */
	private static String hiscoreLine(Component c)
	{
		if (c instanceof javax.swing.JLabel && c.isVisible() && String.valueOf(((javax.swing.JLabel) c).getText()).contains("Hiscores: "))
		{
			return ((javax.swing.JLabel) c).getText();
		}
		if (c instanceof Container)
		{
			for (Component k : ((Container) c).getComponents())
			{
				String found = hiscoreLine(k);
				if (found != null)
				{
					return found;
				}
			}
		}
		return null;
	}

	@Test
	public void rowsSayWhatTheyAreWorth()
	{
		Picks.Pick p = new Gson().fromJson("{\"id\":\"a\",\"title\":\"t\",\"pts\":25}", Picks.Pick.class);
		assertEquals(" · 25 pts", PicksSection.pointsLabel(p));
		assertEquals("", PicksSection.pointsLabel(new Gson().fromJson("{\"id\":\"a\"}", Picks.Pick.class)));
	}

	@Test
	public void buttonsCallBack() throws Exception
	{
		TaskMasterPanel panel = panel();
		panel.setUploadEnabled(true, true);
		panel.setPicks(new Gson().fromJson(PICKS, Picks.class), 1);
		flush();
		for (String b : new String[]{"Open website", "Copy my profile", "Copy share link", "Save profile as...", "Sync"})
		{
			need(panel, AbstractButton.class, b).doClick();
		}
		assertEquals(List.of("open", "copy", "share", "save", "sync"), calls);
	}
}
