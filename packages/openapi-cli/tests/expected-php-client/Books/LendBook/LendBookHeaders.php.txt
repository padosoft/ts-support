<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Feature\Client\Library\Books\LendBook;

use Padosoft\OpenApi\Data\Data;
use Padosoft\OpenApi\Data\Missing;
use Padosoft\OpenApi\Data\Wire;

final readonly class LendBookHeaders implements Data
{
    public function __construct(
        #[Wire('X-Library-Branch')]
        public int|Missing $xLibraryBranch = Missing::Value,
    ) {}
}
