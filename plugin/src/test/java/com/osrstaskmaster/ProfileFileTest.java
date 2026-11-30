package com.osrstaskmaster;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/**
 * The profile file's name, and what happens without a folder. The write itself (a temp file in the
 * plugin's folder, moved over the old file in one step so it is never half written) goes through
 * RuneLite's Filepath, which a test can only create with Filepath.Unchecked. That is the one API
 * the Plugin Hub says stops a plugin from being reviewed automatically, so no test uses it: the
 * write is checked by hand in RuneLite (Copy my profile, then Save profile as...).
 */
public class ProfileFileTest
{
	@Test
	public void theFileNameKeepsOnlySafeCharacters()
	{
		assertEquals("Zezima.json", ProfileFiles.fileNameFor("Zezima"));
		assertEquals("A B_c-d.json", ProfileFiles.fileNameFor("A B_c-d"));
		assertEquals("a_b__.json", ProfileFiles.fileNameFor("a/b\\."));
		assertEquals("profile.json", ProfileFiles.fileNameFor(null));
	}

	@Test
	public void theNameComesFromThePlayerSection()
	{
		assertEquals("Zezima", ProfileFiles.nameOf(java.util.Collections.singletonMap("player", java.util.Collections.singletonMap("name", "Zezima"))));
		assertEquals(null, ProfileFiles.nameOf(java.util.Collections.singletonMap("player", "not a map")));
		assertEquals(null, ProfileFiles.nameOf(new java.util.HashMap<>()));
	}

	@Test
	public void withoutAFolderNothingIsSavedAndNothingFails()
	{
		new ProfileFiles().write("{}", "Zezima"); // no init(): the plugin folder couldn't be made
	}
}
