package com.osrstaskmaster;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Map;
import org.junit.Test;

public class SupplyReaderTest
{
	private static SupplyReader.Stack s(String name, int qty)
	{
		return new SupplyReader.Stack(name, qty);
	}

	@Test
	public void onlyAllowlistedItemsAreCountedAndNothingElseIsKept()
	{
		Map<String, Integer> c = SupplyReader.read(Arrays.asList(
			s("Shark", 120), s("Magic logs", 12), s("Abyssal whip", 1), s("Coins", 5_000_000), s("Dragon claws", 1)));
		assertEquals(2, c.size());
		assertEquals(Integer.valueOf(120), c.get("Shark"));
		assertEquals(Integer.valueOf(12), c.get("Magic logs"));
	}

	@Test
	public void potionDosesOfEverySizeAddUpAsDoses()
	{
		Map<String, Integer> c = SupplyReader.read(Arrays.asList(
			s("Prayer potion(4)", 3), s("Prayer potion(3)", 2), s("Prayer potion(1)", 1),
			s("Super ranging (4)", 2), s("Super ranging (2)", 1)));
		assertEquals("3x4 + 2x3 + 1", Integer.valueOf(19), c.get("Prayer potion"));
		assertEquals("a family with a space before the dose", Integer.valueOf(10), c.get("Super ranging"));
		assertEquals(2, c.size());
	}

	@Test
	public void potionStorageDosesJoinThePotionsHeldInTheBank()
	{
		Map<String, Integer> c = SupplyReader.read(
			Arrays.asList(s("Prayer potion(4)", 2), s("Shark", 10)),
			Arrays.asList(s("Prayer potion(4)", 37), s("Super ranging (4)", 12), s("Abyssal whip", 5), s("Stamina potion(4)", 0)));
		assertEquals("2x4 in the bank + 37 stored", Integer.valueOf(45), c.get("Prayer potion"));
		assertEquals(Integer.valueOf(12), c.get("Super ranging"));
		assertEquals(Integer.valueOf(10), c.get("Shark"));
		assertEquals("only allowlisted potions with doses", 3, c.size());
		assertEquals("no storage is the same as none", SupplyReader.read(Arrays.asList(s("Shark", 1))), SupplyReader.read(Arrays.asList(s("Shark", 1)), null));
	}

	@Test
	public void questItemsKeepTheirExactNameAndChargedItemsCountOneEach()
	{
		Map<String, Integer> c = SupplyReader.read(Arrays.asList(
			s("Agility potion(4)", 1), s("Agility potion(3)", 5), s("Digsite pendant (5)", 1), s("Digsite pendant (2)", 1)));
		assertEquals("exact name, not a dose family", Integer.valueOf(1), c.get("Agility potion(4)"));
		assertEquals(Integer.valueOf(2), c.get("Digsite pendant"));
		assertEquals("an Agility potion(3) isn't the quest item and isn't listed", 2, c.size());
	}

	@Test
	public void placeholdersZeroCountsUnknownNamesAndNullsAreIgnored()
	{
		Map<String, Integer> c = SupplyReader.read(Arrays.asList(
			s("Shark", 0), s(null, 5), null, s("Lobster", -1), s("Lobster", 7)));
		assertEquals(1, c.size());
		assertEquals(Integer.valueOf(7), c.get("Lobster"));
		assertTrue(SupplyReader.read(Arrays.asList()).isEmpty());
	}

	@Test
	public void hugeStacksDoNotOverflow()
	{
		Map<String, Integer> c = SupplyReader.read(Arrays.asList(s("Prayer potion(4)", Integer.MAX_VALUE), s("Prayer potion(4)", 5)));
		assertEquals(Integer.valueOf(Integer.MAX_VALUE), c.get("Prayer potion"));
	}

	@Test
	public void theNewCategoriesAreOnTheList()
	{
		for (String n : new String[]{"Elkhorn coral", "Pillar coral", "Umbral coral", "Eye of newt", "Snape grass", "Runite bar", "Uncut onyx", "Teak plank", "Rune arrow"})
		{
			assertTrue(n, SupplyItems.EXACT.contains(n));
		}
		assertTrue(SupplyItems.POTIONS.contains("Prayer potion"));
		assertTrue(SupplyItems.CHARGED.contains("Digsite pendant"));
	}
}
