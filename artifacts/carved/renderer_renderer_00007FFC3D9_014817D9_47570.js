
    # wildcardFilter = "*.txt") before any explicit -Filter.
    if ($wildcardFilter) {
        $results = @($results | Where-Object { $_.Name -like $wildcardFilter })
    }

    # Client-side -Filter (wildcard match on Name). The broker does not
    # implement filter -- without this, all entries are returned and
    # downstream pipeline operations (e.g., Rename-Item) act on every file.
    # Client-side -Include / -Exclude (wildcard match on Name).
    if ($Filter -or $Include -or $Exclude) {
        $results = @($results | Where-Object {
            Test-NameMatchesFilters -Name $_.Name -Filter $Filter -Include $Include -Exclude $Exclude
        })
    }

    # Client-side filtering for -File / -Directory
    if ($File) { $results = @($results | Where-Object { -not $_.IsDirectory }) }
    if ($Directory) { $results = @($results | Where-Object { $_.IsDirectory }) }

    # -Name returns just the name strings instead of full objects
    if ($Name) { return @($results | ForEach-Object { $_.Name }) }

    # Enrich with computed FileInfo properties (Extension, BaseName, etc.)
    $results = @($results | Add-FileInfoProperties)

    return $results
}

function Get-Content {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Get-Content (file reading).
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [string]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string]$LiteralPath,

        [Alias('First', 'Head')]
        [int]$TotalCount = 0,

        [int]$Tail = 0,

        [switch]$Raw,

        [ValidateSet('UTF8', 'Unicode', 'BigEndianUnicode', 'UTF32',
            'BigEndianUTF32', 'ASCII', 'Default', 'Byte')]
        [string]$Encoding = 'UTF8',

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    process {
        $effectivePath = if ($PSBoundParameters.Keys -contains 'LiteralPath') { $LiteralPath } else { $Path }

        if ($ExtraArgs.Count -gt 0) {
            throw 'Unsupported Get-Content arguments.'
        }
        $items = @(Send-FileOperation -Operation 'read_file_bytes' -Path $effectivePath)
        if ($items.Count -eq 0) { return $null }
        $item = $items[0]
        if ($null -ne $item.FileSize -and [long]$item.FileSize -gt 1048576) {
            throw 'File exceeds the maximum read size of 1048576 bytes.'
        }
        if ($items.Count -ne 1 -or $null -eq $item.Base64Content -or
            $null -eq $item.FileSize -or $null -eq $item.BytesRead -or
            [string]$item.Offset -ne '0' -or $item.Truncated -ne $false -or
            [long]$item.FileSize -lt 0 -or
            [long]$item.BytesRead -ne [long]$item.FileSize) {
            throw 'Incomplete file byte response.'
        }
        $content = ConvertFrom-FileBytes -Base64Content $item.Base64Content -Encoding $Encoding -ExpectedLength ([long]$item.BytesRead)
        if ($Encoding -eq 'Byte') {
            if ($Tail -gt 0) { $content = [byte[]]@($content | Select-Object -Last $Tail) }
            elseif ($TotalCount -gt 0) { $content = [byte[]]@($content | Select-Object -First $TotalCount) }
            if ($Raw) { return ,$content }
            return $content
        }
        if ($Tail -gt 0) {
            $start = $content.Length - 1
            if ($start -ge 0 -and $content[$start] -eq "`n") { $start-- }
            for ($line = 0; $line -lt $Tail -and $start -ge 0; $line++) {
                $start = $content.LastIndexOf("`n", $start)
                if ($start -lt 0) { break }
                if ($line -lt $Tail - 1) { $start-- }
            }
            $content = $content.Substring($start + 1)
        } elseif ($TotalCount -gt 0) {
            $end = 0
            for ($line = 0; $line -lt $TotalCount -and $end -lt $content.Length; $line++) {
                $newline = $content.IndexOf("`n", $end)
                if ($newline -lt 0) { $end = $content.Length; break }
                $end = $newline + 1
            }
            $content = $content.Substring(0, $end)
        }
        if ($Raw) { return $content }
        return $content -split "`n"
    }
}

function Get-Item {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Get-Item (file/directory metadata).
        Falls through to the built-in for non-filesystem provider paths.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [string]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string]$LiteralPath,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    process {
        $effectivePath = if ($PSBoundParameters.Keys -contains 'LiteralPath') { $LiteralPath } else { $Path }

        if (Test-IsBrokeredRegistryPath $effectivePath) {
            $info = Get-RegistryHiveInfo $effectivePath
            $results = @(Send-RegistryOperation -Operation 'get_values' -Path $info.Subkey)
            $values = @()
            if ($results.Count -gt 0 -and $results[0].values) {
                $values = @($results[0].values)
            }
            return (ConvertTo-RegistryPSObject -Values $values -HiveFullName $info.HiveFullName -SubkeyOnly $info.SubkeyOnly -Hive $info.Hive)
        }

        if (-not (Test-IsFileSystemPath $effectivePath)) {
            return Microsoft.PowerShell.Management\Get-Item @PSBoundParameters
        }

        $item = Send-FileOperation -Operation 'get_item' -Path $effectivePath
        return ($item | Add-FileInfoProperties)
    }
}

function Test-Path {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Test-Path.
        Falls through to the built-in for non-filesystem provider paths.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [string]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string]$LiteralPath,

        [string]$PathType,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    $effectivePath = if ($PSBoundParameters.Keys -contains 'LiteralPath') { $LiteralPath } else { $Path }

    if (Test-IsBrokeredRegistryPath $effectivePath) {
        $subkey = Convert-RegistryPathToSubkey $effectivePath
        $results = @(Send-RegistryOperation -Operation 'enumerate_key' -Path $subkey)
        return ($results.Count -gt 0)
    }

    if (-not (Test-IsFileSystemPath $effectivePath)) {
        return Microsoft.PowerShell.Management\Test-Path @PSBoundParameters
    }

    $params = @{}
    if ($PathType) { $params['path_type'] = $PathType }

    $items = @(Send-FileOperation -Operation 'test_path' -Path $effectivePath -Params $params)
    if ($items.Count -gt 0) {
        return $items[0].Exists
    }
    return $false
}

function Get-FileHash {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Get-FileHash.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory)]
        [string]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string]$LiteralPath,

        [string]$Algorithm = 'SHA256',

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    $effectivePath = if ($PSBoundParameters.Keys -contains 'LiteralPath') { $LiteralPath } else { $Path }
    $params = @{ algorithm = $Algorithm }
    $result = Send-FileOperation -Operation 'get_file_hash' -Path $effectivePath -Params $params
    return $result
}

function Get-Acl {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Get-Acl.
    .DESCRIPTION
        Returns Path, Sddl, Owner, and an Access array of filesystem rules,
        including identities, rights, allow/deny type, and inheritance flags.
        Unresolved identities remain SID strings. DaclPresent and DaclIsNull
        distinguish missing/null DACLs from empty DACLs; unrestricted access is
        represented by a synthetic Everyone rule. This lists local permissions,
        not effective access or cloud-sharing permissions. Callback rules are
        marked IsCallback and their displayed rights include
        "(callback-dependent)"; payloads remain in Sddl and are not evaluated.
        A missing Owner is omitted with an OwnerError, preserving Path/Sddl.
        AccessRulesComplete indicates whether all rules could be decoded.
        Unsupported ACE layouts preserve Path, Sddl, and Owner, but omit Access
        and return AccessRulesComplete=false with an AccessError description.
        Expanding Access then fails explicitly instead of showing a partial list.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory)]
        [string]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string]$LiteralPath,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    $effectivePath = if ($PSBoundParameters.Keys -contains 'LiteralPath') { $LiteralPath } else { $Path }
    return Send-FileOperation -Operation 'get_acl' -Path $effectivePath
}

function Format-Hex {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Format-Hex file paths.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory)]
        [string[]]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory)]
        [Alias('PSPath', 'LP')]
        [string[]]$LiteralPath,

        [Parameter(ParameterSetName = 'ByInputObject', Mandatory, ValueFromPipeline)]
        [PSObject]$InputObject,

        [Parameter(ParameterSetName = 'ByInputObject')]
        [object]$Encoding,

        [long]$Count = [long]::MaxValue,

        [long]$Offset = 0,

        [Parameter(ParameterSetName = 'ByInputObject')]
        [switch]$Raw,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    begin {
        # Note: Offset and Count are PowerShell 7+ parameters
        if ($PSCmdlet.ParameterSetName -eq 'ByInputObject') {
            $nativeParams = @{}
            if ($PSBoundParameters.Keys -contains 'Encoding') { $nativeParams['Encoding'] = $Encoding }
            if ($PSBoundParameters.Keys -contains 'Count') { $nativeParams['Count'] = $Count }
            if ($PSBoundParameters.Keys -contains 'Offset') { $nativeParams['Offset'] = $Offset }
            if ($Raw) { $nativeParams['Raw'] = $true }
        }
    }

    process {
        if ($PSCmdlet.ParameterSetName -eq 'ByInputObject') {
            $InputObject | Microsoft.PowerShell.Utility\Format-Hex @nativeParams
        }
    }

    end {
        if ($PSCmdlet.ParameterSetName -eq 'ByInputObject') { return }

        $paths = if ($PSCmdlet.ParameterSetName -eq 'LiteralPath') { $LiteralPath } else { $Path }
        $isLiteral = ($PSCmdlet.ParameterSetName -eq 'LiteralPath')
        foreach ($pathValue in $paths) {
            if (-not (Test-IsFileSystemPath $pathValue)) {
                $nativeParams = @{}
                if ($isLiteral) { $nativeParams['LiteralPath'] = @($pathValue) } else { $nativeParams['Path'] = @($pathValue) }
                if ($PSBoundParameters.Keys -contains 'Count') { $nativeParams['Count'] = $Count }
                if ($PSBoundParameters.Keys -contains 'Offset') { $nativeParams['Offset'] = $Offset }
                Microsoft.PowerShell.Utility\Format-Hex @nativeParams
                continue
            }

            $resolvedPaths = @(Get-BrokerResolvedFileSystemPath -Path $pathValue -LiteralPath:$isLiteral -FileOnly)
            foreach ($resolvedPath in $resolvedPaths) {
                $params = @{ offset = $Offset.ToString() }
                if ($PSBoundParameters.Keys -contains 'Count') { $params['count'] = $Count.ToString() }
                $items = @(Send-FileOperation -Operation 'read_file_bytes' -Path $resolvedPath -Params $params)
                if ($items.Count -eq 0 -or $null -eq $items[0].Base64Content) { continue }
                $bytes = [Convert]::FromBase64String($items[0].Base64Content)
                New-FormatHexOutput -Label $resolvedPath -Bytes $bytes -Offset 0 -Count ([long]::MaxValue) -DisplayOffset $Offset
                $truncatedProperty = $items[0].PSObject.Properties['Truncated']
                if ($null -ne $truncatedProperty -and $truncatedProperty.Value) {
                    $fileSize = $items[0].FileSize
                    if ($null -ne $fileSize) {
                        "NOTE: Output truncated. Full file size is $fileSize bytes. Use -Offset to read additional byte ranges."
                    } else {
                        'NOTE: Output truncated. Use -Offset to read additional byte ranges.'
                    }
                }
            }
        }
    }
}

function Resolve-Path {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Resolve-Path.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [string[]]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string[]]$LiteralPath,

        [switch]$Relative,

        [string]$RelativeBasePath,

        [System.Management.Automation.PSCredential]$Credential,

        [switch]$Force,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    process {
        $paths = if ($PSCmdlet.ParameterSetName -eq 'LiteralPath') { $LiteralPath } else { $Path }
        $isLiteral = ($PSCmdlet.ParameterSetName -eq 'LiteralPath')

        foreach ($pathValue in $paths) {
            if (-not (Test-IsFileSystemPath $pathValue)) {
                $nativeParams = @{}
                if ($isLiteral) { $nativeParams['LiteralPath'] = @($pathValue) } else { $nativeParams['Path'] = @($pathValue) }
                if ($Relative) { $nativeParams['Relative'] = $true }
                if ($PSBoundParameters.Keys -contains 'Credential') { $nativeParams['Credential'] = $Credential }
                Microsoft.PowerShell.Management\Resolve-Path @nativeParams
                continue
            }

            $basePath = $RelativeBasePath
            if ($Relative -and (-not [string]::IsNullOrEmpty($RelativeBasePath)) -and (Test-IsFileSystemPath $RelativeBasePath)) {
                $resolvedBasePaths = @(Get-BrokerResolvedFileSystemPath -Path $RelativeBasePath -LiteralPath)
                if ($resolvedBasePaths.Count -gt 0) { $basePath = $resolvedBasePaths[0] }
            }

            $resolvedPaths = @(Get-BrokerResolvedFileSystemPath -Path $pathValue -LiteralPath:$isLiteral)
            foreach ($resolvedPath in $resolvedPaths) {
                if ($Relative) {
                    ConvertTo-RelativeResolvedPath -Path $resolvedPath -BasePath $basePath
                } else {
                    ConvertTo-ResolvePathObject -Path $resolvedPath
                }
            }
        }
    }
}

function Split-Path {
    <#
    .SYNOPSIS
        Proxy for Split-Path, with broker-mediated filesystem resolution.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [string[]]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string[]]$LiteralPath,

        [switch]$Parent,

        [switch]$Leaf,

        [switch]$LeafBase,

        [switch]$Extension,

        [switch]$Qualifier,

        [switch]$NoQualifier,

        [switch]$IsAbsolute,

        [switch]$Resolve,

        [System.Management.Automation.PSCredential]$Credential,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    process {
        $splitSwitches = @($Parent, $Leaf, $LeafBase, $Extension, $Qualifier, $NoQualifier, $IsAbsolute)
        $selectedSwitchCount = @($splitSwitches | Where-Object { $_ }).Count
        if ($selectedSwitchCount -gt 1) {
            Write-Error 'The split location parameters are mutually exclusive.'
            return
        }

        $paths = if ($PSCmdlet.ParameterSetName -eq 'LiteralPath') { $LiteralPath } else { $Path }
        $isLiteral = ($PSCmdlet.ParameterSetName -eq 'LiteralPath')
        $mode = Get-SplitPathMode -Parent:$Parent -Leaf:$Leaf -LeafBase:$LeafBase -Extension:$Extension -Qualifier:$Qualifier -NoQualifier:$NoQualifier -IsAbsolute:$IsAbsolute

        foreach ($pathValue in $paths) {
            $nativeParams = @{}
            # Note: LeafBase and Extension are PowerShell 7+ only
            if ($isLiteral) { $nativeParams['LiteralPath'] = @($pathValue) } else { $nativeParams['Path'] = @($pathValue) }
            if ($Parent) { $nativeParams['Parent'] = $true }
            if ($Leaf) { $nativeParams['Leaf'] = $true }
            if ($LeafBase) { $nativeParams['LeafBase'] = $true }
            if ($Extension) { $nativeParams['Extension'] = $true }
            if ($Qualifier) { $nativeParams['Qualifier'] = $true }
            if ($NoQualifier) { $nativeParams['NoQualifier'] = $true }
            if ($IsAbsolute) { $nativeParams['IsAbsolute'] = $true }
            if ($Resolve) { $nativeParams['Resolve'] = $true }
            if ($PSBoundParameters.Keys -contains 'Credential') { $nativeParams['Credential'] = $Credential }

            if (-not (Test-IsFileSystemPath $pathValue)) {
                Microsoft.PowerShell.Management\Split-Path @nativeParams
                continue
            }

            if (-not $Resolve -or $IsAbsolute) {
                Get-SplitPathPart -Path $pathValue -Mode $mode
                continue
            }

            $resolvedPaths = @(Get-BrokerResolvedFileSystemPath -Path $pathValue -LiteralPath:$isLiteral)
            foreach ($resolvedPath in $resolvedPaths) {
                Get-SplitPathPart -Path $resolvedPath -Mode $mode
            }
        }
    }
}

function Get-ItemProperty {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Get-ItemProperty.
        Registry -Path supports a terminal \*; -LiteralPath is never expanded.
        Falls through to the built-in for non-filesystem provider paths.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [string]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string]$LiteralPath,

        [string[]]$Name,

        [string[]]$Include,

        [string[]]$Exclude,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    $effectivePath = if ($PSBoundParameters.Keys -contains 'LiteralPath') { $LiteralPath } else { $Path }

    if (Test-IsBrokeredRegistryPath $effectivePath) {
        $info = Get-RegistryHiveInfo $effectivePath
        $isLiteral = $PSBoundParameters.Keys -contains 'LiteralPath'
        $results = @(Get-BrokerRegistryValues -Path $effectivePath -Name $Name -LiteralPath:$isLiteral)
        $applyLeafFilters = (-not $isLiteral) -and (Test-ContainsWildcard $effectivePath) -and ($Include -or $Exclude)
        foreach ($result in $results) {
            if ($applyLeafFilters) {
                $leaf = Get-SplitPathPart -Path $result.path -Mode 'Leaf'
                if (-not (Test-NameMatchesFilters -Name $leaf -Include $Include -Exclude $Exclude)) {
                    continue
                }
            }
            $values = @()
            if ($result.values) { $values = @($result.values) }
            $subkeyOnly = $result.path.Substring($info.Hive.Length + 1)
            ConvertTo-RegistryPSObject -Values $values -HiveFullName $info.HiveFullName -SubkeyOnly $subkeyOnly -Hive $info.Hive
        }
        return
    }

    if (-not (Test-IsFileSystemPath $effectivePath)) {
        return Microsoft.PowerShell.Management\Get-ItemProperty @PSBoundParameters
    }

    $params = @{}
    if ($Name) { $params['name'] = $Name }

    $item = Send-FileOperation -Operation 'get_item' -Path $effectivePath
    if ($null -eq $item) { return $null }
    if ($Name) {
        $filtered = @{}
        foreach ($n in $Name) {
            if ($item.PSObject.Properties.Name -contains $n) {
                $filtered[$n] = $item.$n
            }
        }
        return $filtered
    }
    return $item
}

function Get-ItemPropertyValue {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Get-ItemPropertyValue.
        Returns just the value(s) of the named properties, in the order
        specified by -Name (matching native cmdlet behavior).
        Registry -Path supports a terminal \*; -LiteralPath is never expanded.
        Falls through to the built-in for non-filesystem / non-brokered
        provider paths.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Mandatory, Position = 0, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [string[]]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string[]]$LiteralPath,

        [Parameter(Position = 1, Mandatory)]
        [Alias('PSProperty')]
        [string[]]$Name,

        [string]$Filter,

        [string[]]$Include,

        [string[]]$Exclude,

        [System.Management.Automation.PSCredential]$Credential,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    process {
        $paths = if ($PSCmdlet.ParameterSetName -eq 'LiteralPath') { $LiteralPath } else { $Path }
        $isLiteral = ($PSCmdlet.ParameterSetName -eq 'LiteralPath')

        # -Credential is never honored by the broker (the broker runs in its
        # own security context). Fail fast rather than silently dropping it.
        if ($PSBoundParameters.Keys -contains 'Credential') {
            throw 'Get-ItemPropertyValue: -Credential is not supported by the brokered proxy.'
        }

        foreach ($pathValue in $paths) {
            if (Test-IsBrokeredRegistryPath $pathValue) {
                $results = @(Get-BrokerRegistryValues -Path $pathValue -Name $Name -LiteralPath:$isLiteral)
                $applyLeafFilters = (-not $isLiteral) -and (Test-ContainsWildcard $pathValue) -and ($Include -or $Exclude)
                foreach ($result in $results) {
                    if ($applyLeafFilters) {
                        $leaf = Get-SplitPathPart -Path $result.path -Mode 'Leaf'
                        if (-not (Test-NameMatchesFilters -Name $leaf -Include $Include -Exclude $Exclude)) {
                            continue
                        }
                    }
                    $values = @()
                    if ($result.values) { $values = @($result.values) }
                    $lookup = @{}
                    foreach ($entry in $values) {
                        $vName = $entry.name
                        if ($null -eq $vName) { continue }
                        if ($vName -eq '') { $vName = '(Default)' }
                        $lookup[$vName] = $entry.data
                    }
                    foreach ($n in $Name) {
                        if ($lookup.ContainsKey($n)) {
                            $lookup[$n]
                        } else {
                            Write-Error "Property '$n' does not exist at path '$($result.path)'."
                        }
                    }
                }
                continue
            }

            if (-not (Test-IsFileSystemPath $pathValue)) {
                $nativeParams = @{ Name = $Name }
                if ($isLiteral) { $nativeParams['LiteralPath'] = @($pathValue) } else { $nativeParams['Path'] = @($pathValue) }
                if ($Filter) { $nativeParams['Filter'] = $Filter }
                if ($Include) { $nativeParams['Include'] = $Include }
                if ($Exclude) { $nativeParams['Exclude'] = $Exclude }
                if ($PSBoundParameters.Keys -contains 'Credential') { $nativeParams['Credential'] = $Credential }
                Microsoft.PowerShell.Management\Get-ItemPropertyValue @nativeParams
                continue
            }

            $resolvedPaths = @(Get-BrokerResolvedFileSystemPath -Path $pathValue -LiteralPath:$isLiteral)
            # Apply -Filter/-Include/-Exclude post-resolution against each
            # resolved leaf name, but only when the original path had a
            # wildcard (literal -Path with a non-matching -Filter must still
            # return the value, matching native semantics). Uses the same
            # helper as Get-ChildItem to keep semantics consistent.
            $applyLeafFilters = (-not $isLiteral) -and (Test-ContainsWildcard $pathValue) -and ($Filter -or $Include -or $Exclude)
            foreach ($resolvedPath in $resolvedPaths) {
                if ($applyLeafFilters) {
                    $leaf = Get-SplitPathPart -Path $resolvedPath -Mode 'Leaf'
                    if (-not (Test-NameMatchesFilters -Name $leaf -Filter $Filter -Include $Include -Exclude $Exclude)) {
                        continue
                    }
                }
                $item = Send-FileOperation -Operation 'get_item' -Path $resolvedPath
                if ($null -eq $item) {
                    Write-Error "Cannot find path '$resolvedPath' because it does not exist."
                    continue
                }
                $item = $item | Add-FileInfoProperties
                foreach ($n in $Name) {
                    $prop = $item.PSObject.Properties[$n]
                    if ($null -ne $prop) {
                        $prop.Value
                    } else {
                        Write-Error "Property '$n' does not exist at path '$resolvedPath'."
                    }
                }
            }
        }
    }
}

function Get-AppxProvisionedPackage {
    [CmdletBinding()]
    param(
        # Accepted for compatibility with the real cmdlet's interface.
        [switch]$Online,
        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    $regPath = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Appx\AppxAllUserStore\InboxApplications'
    if (-not (Test-IsBrokeredRegistryPath $regPath)) {
        Write-Error "Registry path not brokered: $regPath"
        return $null
    }

    $info = Get-RegistryHiveInfo $regPath
    $results = @(Send-RegistryOperation -Operation 'enumerate_key' -Path $info.Subkey)
    if (-not $results -or ($results.Count -eq 1 -and $null -eq $results[0])) {
        return @()
    }

    $packages = @()
    foreach ($entry in $results) {
        $subkeys = if ($entry.subkeys) { @($entry.subkeys) } else { @() }
        foreach ($subkey in $subkeys) {
            $name = $subkey
            # Parse package identity from subkey name: Name_Version_Arch_ResourceId_Publisher
            $parts = $name -split '_'
            $h = @{
                PackageName  = if ($parts.Count -ge 1) { $parts[0] } else { $name }
                Version      = if ($parts.Count -ge 2) { $parts[1] } else { '' }
                Architecture = if ($parts.Count -ge 3) { $parts[2] } else { '' }
                ResourceId   = if ($parts.Count -ge 4) { $parts[3] } else { '' }
                PublisherId  = if ($parts.Count -ge 5) { $parts[4] } else { '' }
                DisplayName  = $name
            }
            $packages += ConvertTo-PsObject $h
        }
    }

    return $packages
}

#endregion

#region File Write Proxies

function Set-Content {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Set-Content (overwrite file).
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory)]
        [string]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string]$LiteralPath,

        [Parameter(Position = 1, Mandatory)]
        $Value,

        [string]$Encoding,

        [switch]$NoNewline,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    $effectivePath = if ($PSBoundParameters.Keys -contains 'LiteralPath') { $LiteralPath } else { $Path }
    $params = @{
        content = "$Value"
        append  = $false
    }
    Send-FileOperation -Operation 'write_file' -Path $effectivePath -Params $params | Out-Null
}

function Add-Content {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Add-Content (append to file).
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory)]
        [string]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string]$LiteralPath,

        [Parameter(Position = 1, Mandatory)]
        $Value,

        [string]$Encoding,

        [switch]$NoNewline,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    $effectivePath = if ($PSBoundParameters.Keys -contains 'LiteralPath') { $LiteralPath } else { $Path }
    $params = @{
        content = "$Value"
        append  = $true
    }
    Send-FileOperation -Operation 'write_file' -Path $effectivePath -Params $params | Out-Null
}

function Copy-Item {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Copy-Item.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [string]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string]$LiteralPath,

        [Parameter(Position = 1, Mandatory)]
        [string]$Destination,

        [string]$Filter,

        [string[]]$Include,

        [string[]]$Exclude,

        [switch]$Recurse,

        [switch]$Force,

        [switch]$PassThru,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    begin {
        $allPaths = @()
        $originalPath = $null
    }

    process {
        $effectivePath = if ($PSBoundParameters.Keys -contains 'LiteralPath') { $LiteralPath } else { $Path }
        $isLiteral = $PSBoundParameters.Keys -contains 'LiteralPath'

        # Track the first original path for directory-intent detection.
        if ($null -eq $originalPath) { $originalPath = $effectivePath }

        # Resolve wildcard patterns to concrete paths; the broker only accepts
        # canonical paths.  Non-wildcard paths pass through as a single-element list.
        if (-not $isLiteral -and (Test-ContainsWildcard $effectivePath)) {
            $resolved = @(Get-BrokerResolvedFileSystemPath -Path $effectivePath)
            if ($resolved.Count -eq 0) {
                Write-Error "Cannot find path '$effectivePath' because it does not exist."
                return
            }
            $allPaths += $resolved
        } else {
            $allPaths += $effectivePath
        }
    }

    end {
        if ($allPaths.Count -eq 0) { return }

        Invoke-BrokerFileOperation -Operation 'copy_item' -Paths $allPaths `
            -Destination $Destination -Filter $Filter -Include $Include `
            -Exclude $Exclude -Recurse:$Recurse -Force:$Force -PassThru:$PassThru `
            -DestMustBeDirectory:(Test-ShouldCreateDestDirectory -OriginalPath $originalPath -ResolvedPaths $allPaths -Destination $Destination)
    }
}

function Move-Item {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Move-Item.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [string]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string]$LiteralPath,

        [Parameter(Position = 1, Mandatory)]
        [string]$Destination,

        [string]$Filter,

        [string[]]$Include,

        [string[]]$Exclude,

        [switch]$Force,

        [switch]$PassThru,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    begin {
        $allPaths = @()
        $originalPath = $null
    }

    process {
        $effectivePath = if ($PSBoundParameters.Keys -contains 'LiteralPath') { $LiteralPath } else { $Path }
        $isLiteral = $PSBoundParameters.Keys -contains 'LiteralPath'

        # Track the first original path for directory-intent detection.
        if ($null -eq $originalPath) { $originalPath = $effectivePath }

        # Resolve wildcard patterns to concrete paths; the broker only accepts
        # canonical paths.  Non-wildcard paths pass through as a single-element list.
        if (-not $isLiteral -and (Test-ContainsWildcard $effectivePath)) {
            $resolved = @(Get-BrokerResolvedFileSystemPath -Path $effectivePath)
            if ($resolved.Count -eq 0) {
                Write-Error "Cannot find path '$effectivePath' because it does not exist."
                return
            }
            $allPaths += $resolved
        } else {
            $allPaths += $effectivePath
        }
    }

    end {
        if ($allPaths.Count -eq 0) { return }

        Invoke-BrokerFileOperation -Operation 'move_item' -Paths $allPaths `
            -Destination $Destination -Filter $Filter -Include $Include `
            -Exclude $Exclude -Force:$Force -PassThru:$PassThru `
            -DestMustBeDirectory:(Test-ShouldCreateDestDirectory -OriginalPath $originalPath -ResolvedPaths $allPaths -Destination $Destination)
    }
}

function New-Item {
    <#
    .SYNOPSIS
        Broker-mediated proxy for New-Item.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [string]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string]$LiteralPath,

        [string]$Name,

        [string]$ItemType,

        [string]$Value,

        [switch]$Force,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    $effectivePath = if ($PSBoundParameters.Keys -contains 'LiteralPath') { $LiteralPath } else { $Path }

    # Native New-Item supports -Path (parent) + -Name (child) as an alternative
    # to specifying the full path.  Join them when -Name is provided.
    if ($Name) {
        $effectivePath = Join-Path $effectivePath $Name
    }

    $params = @{}
    if ($ItemType) { $params['item_type'] = $ItemType }
    if ($PSBoundParameters.Keys -contains 'Value') { $params['value'] = $Value }
    if ($Force) { $params['force'] = $true }

    return Send-FileOperation -Operation 'new_item' -Path $effectivePath -Params $params
}

function Rename-Item {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Rename-Item.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [string]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string]$LiteralPath,

        [Parameter(Position = 1, Mandatory)]
        [string]$NewName,

        [switch]$Force,

        [switch]$PassThru,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    process {
        $effectivePath = if ($PSBoundParameters.Keys -contains 'LiteralPath') { $LiteralPath } else { $Path }
        $isLiteral = $PSBoundParameters.Keys -contains 'LiteralPath'

        # Resolve wildcard patterns in Path to concrete paths before sending to the
        # broker, which only accepts canonical paths. Rename-Item only operates on
        # a single item, so error if the wildcard resolves to multiple paths.
        if (-not $isLiteral -and (Test-ContainsWildcard $effectivePath)) {
            $resolvedPaths = @(Get-BrokerResolvedFileSystemPath -Path $effectivePath)
            if ($resolvedPaths.Count -eq 0) {
                Write-Error "Cannot find path '$effectivePath' because it does not exist."
                return
            }
            if ($resolvedPaths.Count -gt 1) {
                Write-Error "Rename-Item: Path '$effectivePath' resolves to multiple items. Rename requires a single source path."
                return
            }
            $effectivePath = $resolvedPaths[0]
        }

        $params = @{ new_name = $NewName }
        if ($Force) { $params['force'] = $true }

        Send-FileOperation -Operation 'rename_item' -Path $effectivePath -Params $params | Out-Null

        if ($PassThru) {
            $parent = Split-Path $effectivePath -Parent
            $newPath = Join-Path $parent $NewName
            return Get-Item -Path $newPath
        }
    }
}

function Out-File {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Out-File.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory)]
        [string]$FilePath,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string]$LiteralPath,

        [Parameter(ValueFromPipeline)]
        $InputObject,

        [switch]$Append,

        [switch]$NoClobber,

        [string]$Encoding,

        [int]$Width,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    begin {
        $allContent = @()
    }

    process {
        if ($null -ne $InputObject) {
            $allContent += ($InputObject | Out-String)
        }
    }

    end {
        $effectivePath = if ($PSBoundParameters.Keys -contains 'LiteralPath') { $LiteralPath } else { $FilePath }
        $content = $allContent -join ''
        $params = @{
            content    = $content
            append     = [bool]$Append
            no_clobber = [bool]$NoClobber
        }
        Send-FileOperation -Operation 'write_file' -Path $effectivePath -Params $params | Out-Null
    }
}

function Select-String {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Select-String (pattern search in files).
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory)]
        [string]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string]$LiteralPath,

        [Parameter(Position = 1, Mandatory)]
        [string]$Pattern,

        [switch]$CaseSensitive,

        [switch]$SimpleMatch,

        [switch]$NotMatch,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    process {
        $effectivePath = if ($PSBoundParameters.Keys -contains 'LiteralPath') { $LiteralPath } else { $Path }
        $isLiteral = $PSBoundParameters.Keys -contains 'LiteralPath'

        # Resolve wildcard paths to concrete file paths so each result carries the
        # actual filename rather than the glob pattern.
        if ($isLiteral) {
            $resolvedPaths = @($effectivePath)
        } else {
            $resolvedPaths = @(Get-BrokerResolvedFileSystemPath -Path $effectivePath -FileOnly)
            if ($resolvedPaths.Count -eq 0) {
                if (Test-Path -Path $effectivePath -PathType Container) {
                    Write-Error "Path '$effectivePath' is a directory, not a file."
                } else {
                    Write-Error "Cannot find path '$effectivePath' because it does not exist."
                }
                return @()
            }
        }

        $results = @()
        foreach ($filePath in $resolvedPaths) {
            $lines = @(Get-Content -LiteralPath $filePath)
            if ($lines.Count -eq 0) { continue }

            $lineNum = 0
            foreach ($line in $lines) {
                $lineNum++
                $matched = $false
                if ($SimpleMatch) {
                    # Escape wildcard characters for literal matching with -like.
                    $escaped = $Pattern -replace '[\[\]*?]', '[$0]'
                    if ($CaseSensitive) {
                        $matched = $line -clike "*$escaped*"
                    } else {
                        $matched = $line -like "*$escaped*"
                    }
                } else {
                    if ($CaseSensitive) {
                        $matched = $line -cmatch $Pattern
                    } else {
                        $matched = $line -match $Pattern
                    }
                }
                if ($NotMatch) { $matched = -not $matched }
                if ($matched) {
                    $results += @{ Path = $filePath; LineNumber = $lineNum; Line = $line; Pattern = $Pattern }
                }
            }
        }
        return $results
    }
}

#endregion

#region File Remove Proxy

function Remove-Item {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Remove-Item.
    #>
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0, Mandatory, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [string]$Path,

        [Parameter(ParameterSetName = 'LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string]$LiteralPath,

        [string]$Filter,

        [string[]]$Include,

        [string[]]$Exclude,

        [switch]$Recurse,

        [switch]$Force,

        [Parameter(ValueFromRemainingArguments)]$ExtraArgs
    )

    process {
        $effectivePath = if ($PSBoundParameters.Keys -contains 'LiteralPath') { $LiteralPath } else { $Path }
        $isLiteral = $PSBoundParameters.Keys -contains 'LiteralPath'

        # Resolve wildcard patterns to concrete paths; the broker only accepts
        # canonical paths.  Non-wildcard paths pass through as a single-element list.
        if (-not $isLiteral -and (Test-ContainsWildcard $effectivePath)) {
            $paths = @(Get-BrokerResolvedFileSystemPath -Path $effectivePath)
            if ($paths.Count -eq 0) {
                Write-Error "Cannot find path '$effectivePath' because it does not exist."
                return
            }
        } else {
            $paths = @($effectivePath)
        }

        Invoke-BrokerFileOperation -Operation 'remove_item' -Paths $paths `
            -Filter $Filter -Include $Include -Exclude $Exclude `
            -Recurse:$Recurse -Force:$Force
    }
}

#endregion

#region Local File Search Proxy

function Search-LocalFile {
    <#
    .SYNOPSIS
        Searches local files through the isolated file service.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Position = 0)]
        [AllowEmptyString()]
        [string]$Keyword = '',

        [string]$FileType = '',

        [long]$StartAt = 0,

        [long]$EndAt = 0,

        [ValidateRange(1, 100)]
        [int]$MaxResults = 5,

        [ValidateNotNullOrEmpty()]
        [string]$RootPath,

        [ValidatePattern('^\.[a-zA-Z0-9]{1,15}$')]
        [string]$FileExtension
    )

    if (($PSBoundParameters.Keys -contains 'FileExtension') -and -not ($PSBoundParameters.Keys -contains 'RootPath')) {
        Write-Error 'FileExtension requires RootPath.'
        return
    }
    if (-not $Keyword -and -not (($PSBoundParameters.Keys -contains 'RootPath') -and ($PSBoundParameters.Keys -contains 'FileExtension'))) {
        Write-Error 'Keyword is required unless RootPath and FileExtension are specified.'
        return
    }

    $request = @{
        type        = 'file_search'
        keyword     = $Keyword
        file_type   = $FileType
        start_at    = $StartAt
        end_at      = $EndAt
        max_results = $MaxResults
    }
    if ($PSBoundParameters.Keys -contains 'RootPath') {
        # Old brokers reject this type instead of ignoring the scope fields.
        $request['type'] = 'scoped_file_search'
        $request['root_path'] = $RootPath
    }
    if ($PSBoundParameters.Keys -contains 'FileExtension') { $request['file_extension'] = $FileExtension }
    $json = $request | ConvertTo-Json -Depth 3 -Compress
    Send-BrokerParsed -JsonPayload $json -DataField 'data'
}

function Get-FileContent {
    <#
    .SYNOPSIS
        Reads supported file content through the isolated file service.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory, Position = 0, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [Alias('FilePath', 'FullName')]
        [string]$Path
    )

    process {
        $request = @{
            type = 'file_content'
            path = $Path
        }
        $json = $request | ConvertTo-Json -Depth 3 -Compress
        Send-BrokerParsed -JsonPayload $json -DataField 'data'
    }
}

#endregion

#region File Metadata Proxy

function Send-FileMetadataOperation {
    <#
    .SYNOPSIS
        Sends a file metadata request to the broker and returns the result.
    #>
    param(
        [Parameter(Mandatory)][string]$Path
    )

    $requestId = [guid]::NewGuid().ToString()
    $request = @{
        type       = 'file_metadata_query'
        path       = $Path
        request_id = $requestId
    }
    $json = $request | ConvertTo-Json -Depth 3 -Compress
    $result = @(Send-BrokerParsed -JsonPayload $json -DataField 'data')
    if ($result.Count -eq 0) { return $null }
    return $result[0]
}

function Get-FileMetadata {
    <#
    .SYNOPSIS
        Reads file metadata using the Windows Shell property system via broker.

    .DESCRIPTION
        Returns metadata properties for a file based on its type (image, audio,
        video, document). Routes through the broker to the browser process which
        uses the Shell COM API (same as File Explorer's Properties dialog).

        Accepts pipeline input from Get-ChildItem for bulk metadata reads.

    .PARAMETER Path
        Path to the file. Accepts pipeline input via FullName property.

    .EXAMPLE
        Get-FileMetadata -Path "C:\Photos\img.jpg"

    .EXAMPLE
        Get-ChildItem -Path "C:\Music" -Filter *.mp3 | Get-FileMetadata
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory, Position = 0, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [Alias('FullName')]
        [string]$Path
    )

    process {
        $result = Send-FileMetadataOperation -Path $Path
        if ($null -ne $result) {
            $result
        }
    }
}

#endregion
# 