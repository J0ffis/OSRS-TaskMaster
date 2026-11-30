package com.osrstaskmaster;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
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

	@Test
	public void writesANewFile() throws Exception
	{
		Path file = dir.getRoot().toPath().resolve("Zezima.json");
		TaskMasterPlugin.writeAtomically(file, bytes("{\"a\":1}"));
		assertArrayEquals(bytes("{\"a\":1}"), Files.readAllBytes(file));
	}

	@Test
	public void replacesTheOldFileAndLeavesNoTempFiles() throws Exception
	{
		Path file = dir.getRoot().toPath().resolve("Zezima.json");
		Files.write(file, bytes("old, longer than the new one"));
		TaskMasterPlugin.writeAtomically(file, bytes("new"));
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
			TaskMasterPlugin.writeAtomically(blocked, bytes("new"));
		}
		catch (java.io.IOException expected)
		{
			// what writeFile logs
		}
		assertArrayEquals(bytes("old"), Files.readAllBytes(file));
		assertTrue("the folder is untouched", Files.isDirectory(blocked.resolve("inside")));
		assertEquals("no temp file left behind", 2, dir.getRoot().listFiles().length);
	}
}
