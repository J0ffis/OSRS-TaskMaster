package com.osrstaskmaster;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import net.runelite.client.util.Filepath;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** The saved profile file is replaced in one move, so it's never half written. */
public class ProfileFileTest
{
	@Rule
	public TemporaryFolder dir = new TemporaryFolder();

	private static byte[] bytes(String s)
	{
		return s.getBytes(StandardCharsets.UTF_8);
	}

	/** The plugin gets its folder from RuneLite; a test makes one the same way RuneLite does. */
	private Filepath folder()
	{
		return Filepath.Unchecked.getRooted(dir.getRoot().toPath());
	}

	@Test
	public void writesANewFile() throws Exception
	{
		ProfileFiles.writeAtomically(folder(), "Zezima.json", bytes("{\"a\":1}"));
		assertArrayEquals(bytes("{\"a\":1}"), Files.readAllBytes(dir.getRoot().toPath().resolve("Zezima.json")));
	}

	@Test
	public void replacesTheOldFileAndLeavesNoTempFiles() throws Exception
	{
		Path file = dir.getRoot().toPath().resolve("Zezima.json");
		Files.write(file, bytes("old, longer than the new one"));
		ProfileFiles.writeAtomically(folder(), "Zezima.json", bytes("new"));
		assertArrayEquals(bytes("new"), Files.readAllBytes(file));
		File[] left = dir.getRoot().listFiles();
		assertEquals("only the profile file is left", 1, left.length);
	}

	@Test
	public void aFailedWriteKeepsTheOldFile() throws Exception
	{
		Path file = dir.getRoot().toPath().resolve("Zezima.json");
		Files.write(file, bytes("old"));
		// The target is a folder that isn't empty, so the move can't replace it.
		Path blocked = dir.getRoot().toPath().resolve("blocked.json");
		Files.createDirectories(blocked.resolve("inside"));
		try
		{
			ProfileFiles.writeAtomically(folder(), "blocked.json", bytes("new"));
		}
		catch (java.io.IOException expected)
		{
			// what write() logs
		}
		assertArrayEquals(bytes("old"), Files.readAllBytes(file));
		assertTrue("the folder is untouched", Files.isDirectory(blocked.resolve("inside")));
		assertEquals("no temp file left behind", 2, dir.getRoot().listFiles().length);
	}

	@Test
	public void theFileNameKeepsOnlySafeCharacters()
	{
		assertEquals("Zezima.json", ProfileFiles.fileNameFor("Zezima"));
		assertEquals("A B_c-d.json", ProfileFiles.fileNameFor("A B_c-d"));
		assertEquals("a_b__.json", ProfileFiles.fileNameFor("a/b\\."));
		assertEquals("profile.json", ProfileFiles.fileNameFor(null));
	}

	@Test
	public void withoutAFolderNothingIsSavedAndNothingFails()
	{
		new ProfileFiles().write("{}", "Zezima"); // no init(): the plugin folder couldn't be made
	}
}
