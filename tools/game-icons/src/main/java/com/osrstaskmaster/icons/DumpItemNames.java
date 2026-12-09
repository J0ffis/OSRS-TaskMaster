package com.osrstaskmaster.icons;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import java.io.File;
import java.io.IOException;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.TreeSet;
import net.runelite.cache.ItemManager;
import net.runelite.cache.definitions.ItemDefinition;
import net.runelite.cache.fs.Store;

/**
 * Writes every distinct item name in the game cache on this PC (noted items and placeholders left
 * out) as a sorted JSON array. Used by scripts\Update-SupplyItems.ps1 to check that each name in
 * SUPPLY_ITEMS is a real item. Nothing is downloaded: the cache is only read.
 *
 * Arguments: --cache <dir> --out <file>
 */
public final class DumpItemNames
{
	public static void main(String[] args) throws IOException
	{
		File cacheDir = null;
		File out = null;
		for (int i = 0; i + 1 < args.length; i += 2)
		{
			if ("--cache".equals(args[i]))
			{
				cacheDir = new File(args[i + 1]);
			}
			else if ("--out".equals(args[i]))
			{
				out = new File(args[i + 1]);
			}
		}
		if (cacheDir == null || out == null || !new File(cacheDir, "main_file_cache.dat2").isFile())
		{
			throw new IOException("Usage: --cache <game cache dir> --out <names.json>. Start RuneLite once so it downloads the cache.");
		}
		TreeSet<String> names = new TreeSet<>();
		try (Store store = new Store(cacheDir))
		{
			store.load();
			ItemManager items = new ItemManager(store);
			items.load();
			items.link();
			for (ItemDefinition def : items.getItems())
			{
				String name = def.getName();
				boolean noted = def.getNotedTemplate() != -1;
				boolean placeholder = def.getPlaceholderTemplateId() != -1;
				if (name != null && !name.isEmpty() && !"null".equals(name) && !noted && !placeholder)
				{
					names.add(name);
				}
			}
		}
		Gson gson = new GsonBuilder().setPrettyPrinting().disableHtmlEscaping().create();
		try (Writer w = Files.newBufferedWriter(out.toPath(), StandardCharsets.UTF_8))
		{
			gson.toJson(names, w);
		}
		System.out.println("Wrote " + names.size() + " item names to " + out);
	}

	private DumpItemNames()
	{
	}
}
